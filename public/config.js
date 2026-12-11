/* One place for the API host.
 *
 * GitHub Pages serves the same files from another host, so there the scripts
 * call the deployed site. Everywhere else the API is on the same origin.
 */
const DEPLOYED_ORIGIN = 'https://mono-terminal-crypto-tracker-q7kuvk.freebuff.site';

export const API_BASE = location.hostname.endsWith('github.io') ? DEPLOYED_ORIGIN : '';
