// Public client settings for Ring Theory.
// The publishable key is meant to ship in client code: row-level security on the
// `progress` table means each signed-in person can only read and write their own row.
window.RT_CONFIG = {
  supabaseUrl: 'https://vsvjuwpgdmtcejaelsqc.supabase.co',
  supabaseKey: 'sb_publishable_FjzXrPrBBIis_-t6zfKJkg_mxpXDDN9'
};
