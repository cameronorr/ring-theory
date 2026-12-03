// Ring Theory app Worker: the static app in ./public, plus a few API routes under /api/.
// Static files are served before this script runs (see "assets" in wrangler.jsonc); only /api/* reaches it.
import { handleTags } from './tags.js';

export default {
	async fetch(request, env) {
		const res = await handleTags(request);
		if (res) return res;
		return env.ASSETS.fetch(request);
	},
};
