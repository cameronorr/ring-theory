// Public client settings for Ring Theory.
// The publishable key is meant to ship in client code: row-level security on the
// `progress` table means each signed-in person can only read and write their own row.
window.RT_CONFIG = {
  supabaseUrl: 'https://vsvjuwpgdmtcejaelsqc.supabase.co',
  supabaseKey: 'sb_publishable_FjzXrPrBBIis_-t6zfKJkg_mxpXDDN9',
  // PDF → MusicXML converter (the Worker in /converter). Leave empty to hide the Convert button.
  converterUrl: 'https://ring-theory-converter.orrca14.workers.dev'
};
