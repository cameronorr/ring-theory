"""Ring Theory converter: a tiny job server that runs Audiveris on uploaded PDFs.

Runs inside the container next to Audiveris. The Worker in front of it handles sign-in checks,
limits and CORS; this server only ever hears from that Worker.

  GET  /health               200 "ok"
  POST /jobs/<id>            body: the PDF. Queues a conversion and answers 202.
  GET  /jobs/<id>            JSON status: queued | running | done | error, with page progress
  GET  /jobs/<id>/result     the MusicXML (.mxl) once done

Jobs run one at a time per container. Files are deleted after an hour, or when the container sleeps.
"""
import http.server
import json
import os
import queue
import re
import resource
import shutil
import subprocess
import threading
import time
import zipfile
import io
import xml.etree.ElementTree as ET

AUDIVERIS = os.environ.get('AUDIVERIS', '/opt/audiveris/bin/Audiveris')
WORK = os.environ.get('WORKDIR', '/work')
PORT = int(os.environ.get('PORT', '8080'))
JOB_TIMEOUT = int(os.environ.get('JOB_TIMEOUT', '1800'))
# Audiveris can convert all pages at once (Book.processAllStubsInParallel), but in 5.11 that mode is not safe:
# it starts every page together on an unbounded thread pool (15 pages on 2 CPUs blew its 120 s per-step limit and
# used 5.8 GB), and pages race to initialise a shared object ("this.parameters is null"), which in testing either
# dropped symbols silently or failed the chart, even with only two pages at a time. Leave it off.
PARALLEL_PAGES = os.environ.get('PARALLEL_PAGES', '0') == '1'
MAX_PDF = 40 * 1024 * 1024
KEEP_SECONDS = 3600
ID_RE = re.compile(r'^[A-Za-z0-9._-]{8,80}$')
STEPS = ['LOAD', 'BINARY', 'SCALE', 'GRID', 'HEADERS', 'STEM_SEEDS', 'BEAMS', 'LEDGERS', 'HEADS', 'STEMS',
         'REDUCTION', 'CUE_BEAMS', 'TEXTS', 'MEASURES', 'CHORDS', 'CURVES', 'SYMBOLS', 'LINKS', 'RHYTHMS', 'PAGE']
STEP_WORDS = {'LOAD': 'opening the page', 'BINARY': 'cleaning up the image', 'SCALE': 'measuring the staff',
              'GRID': 'finding the staves', 'HEADERS': 'reading clefs and key signatures', 'STEM_SEEDS': 'finding stems',
              'BEAMS': 'finding beams', 'LEDGERS': 'finding ledger lines', 'HEADS': 'finding noteheads',
              'STEMS': 'connecting stems', 'REDUCTION': 'sorting out the notes', 'CUE_BEAMS': 'checking small notes',
              'TEXTS': 'reading lyrics and text', 'MEASURES': 'finding bars', 'CHORDS': 'grouping chords',
              'CURVES': 'finding ties and slurs', 'SYMBOLS': 'reading symbols', 'LINKS': 'linking symbols',
              'RHYTHMS': 'working out rhythms', 'PAGE': 'finishing the page'}

jobs = {}
lock = threading.Lock()
todo = queue.Queue()


def now():
    return time.time()


def log(*parts):
    """One line in the container's log (Cloudflare dashboard → Containers → instance → Logs)."""
    print('[converter]', *parts, flush=True)


class JobError(Exception):
    """A failed conversion. kind tells the app whose problem it is: 'pdf' (nothing readable in the chart),
    'server' (Audiveris itself crashed) or 'timeout'."""
    def __init__(self, message, kind):
        super().__init__(message)
        self.kind = kind


def key_line(lines):
    """The line that best explains a failure: the uncaught exception if there is one (with its message when
    that sits on the next line), else the last error-looking line that isn't stack-trace detail."""
    clean = [l.strip() for l in lines]
    nxt = lambda i: clean[i + 1] if i + 1 < len(clean) else ''
    for i, s in enumerate(clean):
        if s.startswith('Exception in thread'):
            text = re.sub(r'^Exception in thread "[^"]*" ', '', s)
            return (text + ' ' + nxt(i) if text.endswith(':') else text)[:180]
        if s.startswith('Error occurred during initialization'):
            return (s + ': ' + nxt(i))[:180]
    for s in reversed(clean):
        if s and not s.startswith(('at ', 'Suppressed:', '...')) and re.search(r'error|exception|could not|cannot|denied|killed', s, re.I):
            return s[:180]
    return clean[-1][:180] if clean else ''


def describe_environment():
    def read(path):
        try:
            with open(path) as fh:
                return fh.read().strip()
        except OSError:
            return '?'
    mem = next((l.split(':')[1].strip() for l in read('/proc/meminfo').splitlines() if l.startswith('MemTotal')), '?')
    limits = {name: resource.getrlimit(getattr(resource, name))[0] for name in ('RLIMIT_AS', 'RLIMIT_NPROC', 'RLIMIT_NOFILE')}
    log('environment: uid=%s home=%s cpus=%s mem=%s overcommit=%s limits=%s tessdata=%s headless=%s' % (
        os.getuid(), os.environ.get('HOME', '(unset)'), os.cpu_count(), mem, read('/proc/sys/vm/overcommit_memory'),
        {k: ('unlimited' if v == resource.RLIM_INFINITY else v) for k, v in limits.items()},
        'set' if os.environ.get('TESSDATA_PREFIX') else 'unset', 'set' if os.environ.get('JAVA_TOOL_OPTIONS') else 'unset'))


def self_check():
    """Start Audiveris once at boot so a broken environment shows up in the log straight away."""
    t = now()
    try:
        r = subprocess.run([AUDIVERIS, '-help'], stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
                           errors='replace', timeout=120, cwd=WORK)
        lines = r.stdout.splitlines()
        if r.returncode == 0:
            log('self-check: Audiveris starts (%.1f s)' % (now() - t))
        else:
            log('self-check FAILED: Audiveris exit %s after %.1f s' % (r.returncode, now() - t))
            for line in lines[-40:]:
                log('  |', line)
    except Exception as e:  # noqa: BLE001 - this is only a diagnostic
        log('self-check FAILED:', repr(e))


def job_view(j):
    with lock:
        pos = 0
        if j['state'] == 'queued':
            pos = sum(1 for o in jobs.values() if o['state'] == 'queued' and o['created'] <= j['created'])
        page, pages, step = j['page'], j['pages'], j['step']
        frac = 0.0
        if j['state'] == 'done':
            frac = 1.0
        elif pages and j['steps']:
            # Pages can be in flight together, so add up how far along each one is.
            frac = min(0.98, sum((si + 1) / len(STEPS) for si in j['steps'].values()) / pages)
        return {'id': j['id'], 'state': j['state'], 'page': page, 'pages': pages,
                'step': STEP_WORDS.get(step, ''), 'progress': round(frac, 3), 'queue': pos,
                'elapsed': round((j['finished'] or now()) - (j['started'] or j['created']), 1),
                'error': j['error'], 'kind': j.get('kind'), 'warnings': j['warnings']}


def merge_movements(paths):
    """Audiveris writes one file per movement when it thinks a new piece starts (an indented system).
    Glue their bars back together, part by part, into a single partwise score."""
    def read(p):
        with zipfile.ZipFile(p) as z:
            names = [n for n in z.namelist() if not n.startswith('META-INF') and n.lower().endswith(('.xml', '.musicxml'))]
            return z.read(names[0])
    roots = [ET.fromstring(read(p)) for p in paths]
    base = roots[0]
    base_parts = base.findall('part')
    for r in roots[1:]:
        for i, part in enumerate(r.findall('part')):
            if i < len(base_parts):
                for m in part.findall('measure'):
                    base_parts[i].append(m)
    data = ET.tostring(base, encoding='utf-8', xml_declaration=True)
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, 'w', zipfile.ZIP_DEFLATED) as z:
        z.writestr('META-INF/container.xml', '<?xml version="1.0" encoding="UTF-8"?><container><rootfiles>'
                   '<rootfile full-path="score.musicxml" media-type="application/vnd.recordare.musicxml+xml"/>'
                   '</rootfiles></container>')
        z.writestr('score.musicxml', data)
    return buf.getvalue()


def run_job(jid):
    j = jobs[jid]
    d = os.path.join(WORK, jid)
    out = os.path.join(d, 'out')
    os.makedirs(out, exist_ok=True)
    with lock:
        j['state'] = 'running'
        j['started'] = now()
    cmd = [AUDIVERIS, '-batch', '-transcribe', '-export']
    if PARALLEL_PAGES:  # off: see the note at PARALLEL_PAGES
        cmd += ['-constant', 'org.audiveris.omr.sheet.Book.processAllStubsInParallel=true']
    cmd += ['-output', out, '--', os.path.join(d, 'chart.pdf')]
    tail = []
    try:
        p = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, errors='replace', cwd=d)
        timer = threading.Timer(JOB_TIMEOUT, p.kill)
        timer.start()
        try:
            for line in p.stdout:
                line = line.rstrip('\n')
                tail.append(line)
                if len(tail) > 60:
                    tail.pop(0)
                m = re.search(r'\|\s*(\d+) sheets? in ', line)
                if m:
                    with lock:
                        j['pages'] = int(m.group(1))
                m = re.search(r'\[[^\]]*#(\d+)\]\s+StepMonitoring\s+\d+\s+\|\s+([A-Z_]+)', line)
                if m and m.group(2) in STEPS:
                    pg, si = int(m.group(1)), STEPS.index(m.group(2))
                    with lock:
                        j['steps'][pg] = max(si, j['steps'].get(pg, -1))
                        if pg >= j['page']:  # the label follows the latest page started
                            j['page'], j['step'] = pg, m.group(2)
                if line.startswith('WARN') and len(j['warnings']) < 20:
                    j['warnings'].append(line[:200])
            p.wait()
        finally:
            timer.cancel()
        mxl = sorted(f for f in os.listdir(out) if f.lower().endswith('.mxl'))
        if p.returncode != 0 and not mxl:
            if p.returncode in (-9, 137):
                raise JobError('timed out', 'timeout')
            why = key_line(tail)
            raise JobError('Audiveris stopped (exit %s)%s' % (p.returncode, ': ' + why if why else ''), 'server')
        if not mxl:
            raise JobError('no music found', 'pdf')
        paths = [os.path.join(out, f) for f in mxl]
        if len(paths) > 1:
            def mvt(f):
                m = re.search(r'\.mvt(\d+)\.mxl$', f)
                return int(m.group(1)) if m else 0
            paths.sort(key=mvt)
            data = merge_movements(paths)
        else:
            with open(paths[0], 'rb') as fh:
                data = fh.read()
        with open(os.path.join(d, 'result.mxl'), 'wb') as fh:
            fh.write(data)
        with lock:
            j['state'] = 'done'
        log('job %s done: %s pages in %.1f s' % (jid, j['pages'] or '?', now() - j['started']))
    except Exception as e:  # noqa: BLE001 - report any failure to the app
        with lock:
            j['state'] = 'error'
            j['error'] = str(e)
            j['kind'] = getattr(e, 'kind', 'server')
            j['log'] = tail[-15:]
        log('job %s failed after %.1f s: %s' % (jid, now() - j['started'], e))
        for line in tail[-40:]:
            log('  |', line)
    finally:
        with lock:
            j['finished'] = now()
        for f in os.listdir(d):
            if f not in ('result.mxl',):
                p2 = os.path.join(d, f)
                shutil.rmtree(p2, ignore_errors=True) if os.path.isdir(p2) else os.remove(p2)


def worker():
    while True:
        jid = todo.get()
        try:
            run_job(jid)
        finally:
            todo.task_done()


def janitor():
    while True:
        time.sleep(300)
        cutoff = now() - KEEP_SECONDS
        with lock:
            old = [k for k, j in jobs.items() if (j['finished'] or j['created']) < cutoff and j['state'] in ('done', 'error')]
            for k in old:
                jobs.pop(k, None)
        for k in old:
            shutil.rmtree(os.path.join(WORK, k), ignore_errors=True)


class Handler(http.server.BaseHTTPRequestHandler):
    server_version = 'RingTheoryConverter/1'

    def log_message(self, fmt, *args):
        pass

    def send(self, code, body=b'', ctype='application/json', extra=None):
        if isinstance(body, (dict, list)):
            body = json.dumps(body).encode()
        elif isinstance(body, str):
            body = body.encode()
        self.send_response(code)
        self.send_header('Content-Type', ctype)
        self.send_header('Content-Length', str(len(body)))
        for k, v in (extra or {}).items():
            self.send_header(k, v)
        self.end_headers()
        self.wfile.write(body)

    def read_body(self):
        """The upload, sent either with a Content-Length or chunked. None if it is too big."""
        if 'chunked' in (self.headers.get('Transfer-Encoding') or '').lower():
            out = bytearray()
            while True:
                size = int(self.rfile.readline().split(b';')[0].strip() or b'0', 16)
                if size == 0:
                    while self.rfile.readline() not in (b'\r\n', b'\n', b''):
                        pass
                    return bytes(out)
                out += self.rfile.read(size)
                self.rfile.readline()
                if len(out) > MAX_PDF:
                    return None
        n = int(self.headers.get('Content-Length') or 0)
        if n > MAX_PDF:
            return None
        return self.rfile.read(n) if n > 0 else b''

    def job_for(self, jid):
        j = jobs.get(jid)
        if not j or j['owner'] != self.headers.get('X-Owner', ''):
            return None
        return j

    def do_GET(self):
        parts = self.path.split('?')[0].strip('/').split('/')
        if parts == ['health']:
            return self.send(200, 'ok', 'text/plain')
        if parts == ['finished']:
            # For the Durable Object in front (never exposed by the Worker): how many jobs are still queued or
            # running, and every finished job with its owner, so it can keep the results after this container sleeps.
            with lock:
                busy = sum(1 for j in jobs.values() if j['state'] in ('queued', 'running'))
                finished = [j for j in jobs.values() if j['state'] in ('done', 'error')]
            return self.send(200, {'busy': busy, 'jobs': [dict(job_view(j), owner=j['owner']) for j in finished]})
        if len(parts) >= 2 and parts[0] == 'jobs' and ID_RE.match(parts[1]):
            j = self.job_for(parts[1])
            if not j:
                return self.send(404, {'error': 'unknown job'})
            if len(parts) == 2:
                return self.send(200, job_view(j))
            if parts[2:] == ['result']:
                path = os.path.join(WORK, j['id'], 'result.mxl')
                if j['state'] != 'done' or not os.path.exists(path):
                    return self.send(409, {'error': 'not ready'})
                with open(path, 'rb') as fh:
                    return self.send(200, fh.read(), 'application/vnd.recordare.musicxml')
        return self.send(404, {'error': 'not found'})

    def do_POST(self):
        parts = self.path.split('?')[0].strip('/').split('/')
        if len(parts) != 2 or parts[0] != 'jobs' or not ID_RE.match(parts[1]):
            return self.send(404, {'error': 'not found'})
        jid = parts[1]
        body = self.read_body()
        if body is None or not body:
            return self.send(413, {'error': 'The PDF must be under 40 MB.'})
        if not body.startswith(b'%PDF'):
            return self.send(415, {'error': 'That file is not a PDF.'})
        with lock:
            if jid in jobs:
                return self.send(409, {'error': 'job exists'})
            d = os.path.join(WORK, jid)
            os.makedirs(d, exist_ok=True)
            with open(os.path.join(d, 'chart.pdf'), 'wb') as fh:
                fh.write(body)
            jobs[jid] = {'id': jid, 'owner': self.headers.get('X-Owner', ''), 'state': 'queued', 'created': now(),
                         'started': None, 'finished': None, 'page': 0, 'pages': 0, 'step': '', 'steps': {}, 'error': None,
                         'warnings': [], 'log': []}
        todo.put(jid)
        return self.send(202, job_view(jobs[jid]))


def main():
    os.makedirs(WORK, exist_ok=True)
    describe_environment()
    threading.Thread(target=self_check, daemon=True).start()
    threading.Thread(target=worker, daemon=True).start()
    threading.Thread(target=janitor, daemon=True).start()
    srv = http.server.ThreadingHTTPServer(('0.0.0.0', PORT), Handler)
    srv.daemon_threads = True
    srv.serve_forever()


if __name__ == '__main__':
    main()
