// Voice commands are intentionally stricter than text: one configured phrase, no
// inferred intent, substring matching, model-generated replies, or AI fallback.
export const MAX_VOICE_BYTES = 2 * 1024 * 1024;
export const MIN_VOICE_CONFIDENCE = 0.85;
export const normalizeVoiceCommand = value => String(value ?? '').normalize('NFKC')
  .toLowerCase().replace(/[^\p{L}\p{M}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();

export function validAudioPath(value) {
  return typeof value === 'string' && /^statics\/media\/[a-zA-Z0-9_-]{1,180}\.ogg$/i.test(value) && value === value.trim();
}

function languageFor(phrase) {
  if (/^[a-z ]+$/.test(phrase)) return 'en';
  if (/^[\p{Script=Devanagari}\p{M} ]+$/u.test(phrase) && /\p{Script=Devanagari}/u.test(phrase)) return 'hi';
  return null;
}

export function voiceGrammar(rules) {
  const grammars = {en: [], hi: []};
  for (const rule of rules) {
    const phrase = normalizeVoiceCommand(rule.trigger);
    const language = languageFor(phrase);
    if (language && phrase.length <= 80 && phrase.split(' ').length <= 8 &&
        !grammars[language].includes(phrase)) grammars[language].push(phrase);
  }
  // Do not silently drop rules if a tenant's grammar exceeds the safe limit.
  if (grammars.en.length + grammars.hi.length > 100) throw new Error('Voice grammar too large');
  return grammars;
}

function oneEditApart(a, b) {
  if (Math.abs(a.length-b.length)>1) return false;
  if (a.length>b.length) [a,b]=[b,a];
  let i=0,j=0,edits=0;
  while(i<a.length && j<b.length) {
    if(a[i]===b[j]) {i++; j++; continue;}
    if(++edits>1) return false;
    if(a.length===b.length) i++;
    j++;
  }
  return edits+(b.length-j)===1;
}

/** @template {{id:string,trigger:string,reply:string}} T
 * @param {T[]} rules
 * @param {unknown} candidates
 * @returns {T|null}
 */
export function selectVoiceRule(rules, candidates) {
  if (!Array.isArray(candidates) || candidates.length > 2) throw new Error('Invalid recognition response');
  const matched = new Map();
  const languages = new Set();
  for (const c of candidates) {
    if (!c || !['en','hi'].includes(c.language) || typeof c.text !== 'string' ||
        typeof c.confidence !== 'number' || !Number.isFinite(c.confidence) ||
        c.confidence<0 || c.confidence>1 || typeof c.unknown !== 'boolean') throw new Error('Invalid recognition candidate');
    if (languages.has(c.language)) throw new Error('Duplicate recognition language');
    languages.add(c.language);
    if (c.unknown || c.confidence<MIN_VOICE_CONFIDENCE || /\[unk\]/i.test(c.text)) continue;
    // A cross-language disagreement is rejected even if one match has higher confidence.
    const text=normalizeVoiceCommand(c.text);
    if (!text || languageFor(text)!==c.language) continue;
    const eligible=rules.filter(r=>languageFor(normalizeVoiceCommand(r.trigger))===c.language);
    let hits=eligible.filter(r=>normalizeVoiceCommand(r.trigger)===text);
    // At most one edit for long, single Latin words, only with high speech confidence.
    if (!hits.length && c.language==='en' && c.confidence>=0.95 && /^[a-z]{6,}$/.test(text)) {
      hits=eligible.filter(r=>/^[a-z]{6,}$/.test(normalizeVoiceCommand(r.trigger)) &&
          oneEditApart(text,normalizeVoiceCommand(r.trigger)));
    }
    for (const hit of hits) matched.set(hit.id,hit);
  }
  return matched.size===1 ? [...matched.values()][0] : null;
}

export function validateVoiceUrl(value, secret) {
  const url=new URL(value);
  if (!['http:','https:'].includes(url.protocol) || url.username || url.password ||
      url.pathname!=='/recognize' || url.search || url.hash || typeof secret!=='string' || secret.length<32) {
    throw new Error('Invalid voice service configuration');
  }
  return url.toString();
}

export async function recognizeVoice(url, secret, audio, rules, fetchImpl=fetch) {
  const grammars=voiceGrammar(rules);
  if (!grammars.en.length && !grammars.hi.length) return null;
  if (!Buffer.isBuffer(audio) || audio.length>MAX_VOICE_BYTES || audio.subarray(0,4).toString()!=='OggS') throw new Error('Invalid audio');
  const response=await fetchImpl(validateVoiceUrl(url,secret), {
    method:'POST',redirect:'error',signal:AbortSignal.timeout(15000),
    headers:{'content-type':'application/json','x-voice-secret':secret},
    body:JSON.stringify({audio:audio.toString('base64'),grammars})
  });
  if (!response.ok) throw new Error('Voice service unavailable');
  const payload=await response.json();
  return selectVoiceRule(rules,payload.candidates);
}
