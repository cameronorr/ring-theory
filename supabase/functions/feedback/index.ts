// Receives notes from the owner's feedback button (public/feedback.js) on every site it's on.
//
// The page can't be trusted to decide who the owner is, so this does. A browser earns a key for one site by being
// signed in to an owner's Ring Theory account, or by opening a single-use link made on a browser that has a key.
// Only hashes of keys and links are stored. Tables: supabase/migrations/20261230100000_feedback_inbox.sql
import postgres from 'npm:postgres@3.4.7'

const sql = postgres(Deno.env.get('SUPABASE_DB_URL')!, { max: 2, prepare: false, idle_timeout: 20 })

const MOST_BYTES = 1_500_000
const NOTES_PER_HOUR = 60
const PICTURES = ['image/jpeg', 'image/png', 'image/webp']

// No cookies are involved, so any page may ask. What it gets depends on the key it sends.
const headers = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, content-type',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Max-Age': '86400',
  'Cache-Control': 'no-store',
}
const reply = (status: number, body: unknown) => Response.json(body, { status, headers })
class Refused extends Error {
  constructor(readonly status: number, readonly code: string) {
    super(code)
  }
}

const secret = () => crypto.getRandomValues(new Uint8Array(32)).reduce((s, b) => s + b.toString(16).padStart(2, '0'), '')
async function hash(text: string) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return new Uint8Array(bytes).reduce((s, b) => s + b.toString(16).padStart(2, '0'), '')
}
const bearer = (req: Request) => req.headers.get('Authorization')?.replace(/^Bearer /i, '') ?? ''
const clip = (value: unknown, most: number) => (typeof value === 'string' && value.trim() ? value.trim().slice(0, most) : null)

/** The site a request comes from, by the address the browser puts on it. */
async function siteOf(req: Request): Promise<string> {
  const [site] = await sql`select id from feedback.sites where ${req.headers.get('Origin') ?? ''} = any (origins)`
  if (!site) throw new Refused(403, 'unknown_site')
  return site.id
}

/** The browser whose key was sent. The key has to belong to the site the request comes from. */
async function deviceOf(req: Request): Promise<{ id: string; site: string }> {
  const site = await siteOf(req)
  const [device] = await sql`
    update feedback.devices set last_used_at = now()
    where key_hash = ${await hash(bearer(req))} and site = ${site} returning id, site`
  if (!device) throw new Refused(401, 'bad_key')
  return device as { id: string; site: string }
}

async function newKey(req: Request, site: string) {
  const key = secret()
  await sql`insert into feedback.devices (site, key_hash, browser)
    values (${site}, ${await hash(key)}, ${clip(req.headers.get('User-Agent'), 400)})`
  return reply(201, { key })
}

/** Signed in to Ring Theory as the owner. */
async function unlock(req: Request) {
  const site = await siteOf(req)
  if (site !== 'ring-theory') throw new Refused(403, 'unknown_site')
  const who = await fetch(`${Deno.env.get('SUPABASE_URL')}/auth/v1/user`, {
    headers: { apikey: Deno.env.get('SUPABASE_ANON_KEY')!, Authorization: `Bearer ${bearer(req)}` },
  })
  if (who.status >= 500) throw new Error(`auth answered ${who.status}`)
  const id = who.ok ? (await who.json()).id : null
  if (!id) throw new Refused(401, 'signed_out')
  const [owner] = await sql`select 1 from feedback.owners where user_id = ${id}`
  if (!owner) throw new Refused(403, 'not_owner')
  return newKey(req, site)
}

/** Opened a link made by `link`. */
async function redeem(req: Request, body: Record<string, unknown>) {
  const site = await siteOf(req)
  const [ticket] = await sql`
    delete from feedback.tickets where hash = ${await hash(String(body.ticket ?? ''))} and site = ${site} and expires_at > now()
    returning site`
  if (!ticket) throw new Refused(403, 'bad_link')
  return newKey(req, site)
}

/** The addresses the button can be turned on at. */
async function sites(req: Request) {
  await deviceOf(req)
  return reply(200, await sql`select name, unnest(origins) as address from feedback.sites order by name, address`)
}

/** Makes a link that turns the button on at another address, once, within 15 minutes. */
async function link(req: Request, body: Record<string, unknown>) {
  await deviceOf(req)
  const address = String(body.address ?? '')
  const ticket = secret()
  await sql`delete from feedback.tickets where expires_at < now()`
  const [made] = await sql`
    insert into feedback.tickets (hash, site) select ${await hash(ticket)}, id from feedback.sites where ${address} = any (origins)
    returning site`
  if (!made) throw new Refused(400, 'unknown_site')
  return reply(201, { link: `${address}/#feedback=${ticket}` })
}

async function forget(req: Request) {
  const { id } = await deviceOf(req)
  await sql`delete from feedback.devices where id = ${id}`
  return reply(200, {})
}

async function note(req: Request, body: Record<string, unknown>) {
  const device = await deviceOf(req)
  const text = clip(body.text, 5000)
  if (!text) throw new Refused(400, 'empty')
  if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(String(body.id))) throw new Refused(400, 'bad_id')
  const [{ recent }] = await sql`
    select count(*)::int as recent from feedback.notes where device_id = ${device.id} and created_at > now() - interval '1 hour'`
  if (recent >= NOTES_PER_HOUR) throw new Refused(429, 'too_many')

  const [, type, data] = String(body.picture ?? '').match(/^data:([\w/]+);base64,([A-Za-z0-9+/=]+)$/) ?? []
  const picture = data && PICTURES.includes(type) ? Uint8Array.from(atob(data), (c) => c.charCodeAt(0)) : null
  if (picture && picture.length > 1_000_000) throw new Refused(413, 'too_big')
  const written = new Date(String(body.written))

  // The browser sends a note again when it didn't hear back, so the same id is stored once.
  await sql`
    insert into feedback.notes (client_id, written_at, site, device_id, body, page, place, screen, version, browser, picture, picture_type, picture_token)
    values (${String(body.id)}, ${isNaN(+written) ? null : written}, ${device.site}, ${device.id}, ${text}, ${clip(body.page, 1000)},
      ${clip(body.place, 200)}, ${clip(body.screen, 100)}, ${clip(body.version, 100)}, ${clip(req.headers.get('User-Agent'), 400)},
      ${picture}, ${picture ? type : null}, ${picture ? crypto.randomUUID() : null})
    on conflict (client_id) do nothing`
  // Pictures are only needed while the note is being dealt with.
  await sql`update feedback.notes set picture = null where picture is not null and shown_at < now() - interval '30 days'`
  return reply(201, {})
}

/** A note's picture, for whoever was given its address in the inbox. */
async function picture(token: string) {
  const [found] = await sql`select picture, picture_type from feedback.notes where picture_token = ${token} and picture is not null`
  if (!found) throw new Refused(404, 'not_found')
  return new Response(found.picture, { headers: { ...headers, 'Content-Type': found.picture_type, 'X-Content-Type-Options': 'nosniff' } })
}

const ACTIONS: Record<string, (req: Request, body: Record<string, unknown>) => Promise<Response>> = {
  unlock, redeem, sites, link, forget, note,
}

async function readBody(req: Request): Promise<Record<string, unknown>> {
  if (Number(req.headers.get('Content-Length')) > MOST_BYTES) throw new Refused(413, 'too_big')
  const text = await req.text()
  if (text.length > MOST_BYTES) throw new Refused(413, 'too_big')
  const body = text ? await Promise.resolve(text).then(JSON.parse).catch(() => null) : {}
  if (typeof body !== 'object' || body === null) throw new Refused(400, 'bad_request')
  return body
}

Deno.serve(async (req) => {
  try {
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers })
    const path = new URL(req.url).pathname.replace(/^\/(functions\/v1\/)?feedback\/?/, '')
    const token = path.match(/^picture\/([0-9a-f-]{36})$/)?.[1]
    if (req.method === 'GET' && token) return await picture(token)
    if (req.method === 'POST' && Object.hasOwn(ACTIONS, path)) return await ACTIONS[path](req, await readBody(req))
    throw new Refused(404, 'not_found')
  } catch (error) {
    if (error instanceof Refused) return reply(error.status, { code: error.code })
    console.error(error instanceof Error ? error.message : 'unknown error')
    return reply(500, { code: 'failed' })
  }
})
