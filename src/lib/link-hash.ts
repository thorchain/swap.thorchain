import { SUBDOMAIN_ROUTES } from '@/config'

// A swap link may carry `amount=` and `destination=` after `#` instead of in the query, so the browser never
// sends them to a server. LINK_HASH_SCRIPT takes them out of the address bar before any analytics script can
// read the page URL, and keeps them on `window` for useUrlParams; splitLinkHash does the same split for a hash
// that appears later (an in-app navigation). Both keep every other part of the hash exactly as written.

export interface LinkHashValues {
  amount: string | null
  destination: string | null
}

declare global {
  interface Window {
    __swapLinkHash?: LinkHashValues
  }
}

const decode = (value: string) => {
  try {
    return decodeURIComponent(value.replace(/\+/g, ' '))
  } catch {
    return null
  }
}

/** The link's values in a raw hash (the first of each key, as URLSearchParams reads them) and the hash without them. */
export const splitLinkHash = (hash: string): { values?: LinkHashValues; rest: string } => {
  const body = hash.startsWith('#') ? hash.slice(1) : hash
  if (!body) return { rest: hash }
  const keep: string[] = []
  let values: LinkHashValues | undefined
  for (const part of body.split('&')) {
    const eq = part.indexOf('=')
    const key = decode(eq < 0 ? part : part.slice(0, eq))
    if (key === 'amount' || key === 'destination') {
      values ??= { amount: null, destination: null }
      if (values[key] === null) values[key] = eq < 0 ? '' : decode(part.slice(eq + 1))
    } else if (part) keep.push(part)
  }
  return values ? { values, rest: keep.length ? `#${keep.join('&')}` : '' } : { rest: hash }
}

/**
 * splitLinkHash as an inline script for the swap pages (not the subdomain sites, whose `/` is another page), run
 * from `<head>` before the page's other scripts. The analytics scripts run it again first, for a page that is
 * rendered without the head script (a link that 404s); with nothing left to take, it does nothing.
 */
export const LINK_HASH_SCRIPT = `(function(){try{var p=location.pathname;if(${JSON.stringify(SUBDOMAIN_ROUTES.map(r => r.host))}.indexOf(location.hostname)>=0)return;if(p!=='/'&&p.indexOf('/sell-')!==0&&p.indexOf('/widget')!==0)return;var h=location.hash.slice(1);if(!h)return;var keep=[],v=null;h.split('&').forEach(function(s){var i=s.indexOf('='),k=d(i<0?s:s.slice(0,i));if(k==='amount'||k==='destination'){v=v||{amount:null,destination:null};if(v[k]===null)v[k]=i<0?'':d(s.slice(i+1))}else if(s)keep.push(s)});if(!v)return;window.__swapLinkHash=v;history.replaceState(history.state,'',p+location.search+(keep.length?'#'+keep.join('&'):''))}catch(e){}function d(s){try{return decodeURIComponent(s.replace(/\\+/g,' '))}catch(e){return null}}})();`
