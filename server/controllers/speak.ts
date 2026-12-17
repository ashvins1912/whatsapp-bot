import type { Express } from 'express';
import { randomBytes } from 'node:crypto';
import { micDestination } from '../db';

export function registerSpeak(app:Express){
  const origin=process.env.VOICE_MIC_ORIGIN;
  if(origin){
    const u=new URL(origin);
    if(u.protocol!=='https:'||u.username||u.password||u.pathname!=='/'||u.search||u.hash)
      throw Error('VOICE_MIC_ORIGIN requires an HTTPS origin');
  }
  app.get('/speak/:token',async(req,res)=>{
    res.set({'Cache-Control':'private, no-store','Referrer-Policy':'no-referrer','X-Robots-Tag':'noindex, nofollow'});
    const phone=await micDestination(req.params.token).catch(()=>null);
    if(!phone)return res.status(410).send('This link is unavailable. Reply with a number in WhatsApp.');
    const nonce=randomBytes(18).toString('base64');
    res.set('Permissions-Policy','microphone=(self), camera=(), geolocation=()');
    res.set('Content-Security-Policy',`default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'`);
    return res.type('html').send(`<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Speak or type | RelayWA</title>
<style nonce="${nonce}">body{font:17px/1.5 system-ui;color:#16382f;background:#f4f9f7;margin:auto;padding:24px;max-width:440px}
button,select,textarea{font:inherit;box-sizing:border-box;width:100%;padding:12px;border-radius:10px;border:1px solid #97ada6;margin:6px 0 14px}
button{background:#08654e;color:white}button:disabled{opacity:.5}h1{letter-spacing:-1px}small{display:block}</style>
<main><h1>Speak or type</h1><p>Review your message before sending it to +${phone} on WhatsApp.</p>
<label>Language <select id="language"><option value="hi-IN">हिन्दी</option><option value="en-IN">English (India)</option>
<option value="kn-IN">ಕನ್ನಡ</option><option value="ta-IN">தமிழ்</option></select></label>
<small>Your browser may send audio to its speech provider. RelayWA does not receive this recording. You can type instead.</small>
<button id="mic">Tap to speak</button><div role="status" id="status"></div>
<label>Message <textarea id="draft" maxlength="1000" rows="4"></textarea></label>
<button id="open" disabled>Open WhatsApp</button><small>Tap Send in WhatsApp to finish.</small></main>
<script nonce="${nonce}">
const el=id=>document.getElementById(id),draft=el('draft'),mic=el('mic'),openChat=el('open'),statusText=el('status');
const Speech=window.SpeechRecognition||window.webkitSpeechRecognition;
draft.oninput=()=>{openChat.disabled=!draft.value.trim()};
if(!Speech||!window.isSecureContext){mic.disabled=true;statusText.textContent='Voice input unavailable. Type your message below.'}
mic.onclick=()=>{
  try{
    const rec=new Speech();rec.lang=el('language').value;rec.interimResults=false;rec.continuous=false;
    mic.disabled=true;statusText.textContent='Listening…';
    rec.onresult=e=>{draft.value=e.results[0][0].transcript.slice(0,1000);draft.oninput();statusText.textContent='Review or edit your message.'};
    rec.onerror=()=>{statusText.textContent='Could not hear you. Try again or type below.'};
    rec.onend=()=>{mic.disabled=false;if(statusText.textContent==='Listening…')statusText.textContent='Try again or type below.'};
    rec.start();
  }catch{mic.disabled=false;statusText.textContent='Voice input unavailable. Type below.'}
};
openChat.onclick=()=>{if(draft.value.trim())location.assign('https://wa.me/${phone}?text='+encodeURIComponent(draft.value.trim()))};
</script></html>`);
  });
}
