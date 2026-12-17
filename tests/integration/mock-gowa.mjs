// Synthetic GOWA REST contract; never connects to WhatsApp or the internet.
import http from 'node:http';
import {readFileSync} from 'node:fs';
let requests=0, accepted=0, keyword=0, fallback=0, lid=0, voiceHi=0, voiceMixed=0;
const devices=new Set(['fixture-device','fixture-voice-hi','fixture-keyboard']);
http.createServer(async (req,res)=>{
  res.setHeader('Content-Type','application/json');
  const reply=(status,body)=>{res.writeHead(status);res.end(JSON.stringify(body));};
  if(req.url==='/counts') return reply(200,{requests,accepted,keyword,fallback,lid,voiceHi,voiceMixed});
  if(req.url==='/health') return reply(200,{ok:true});
  if(req.url?.startsWith('/statics/media/')) {
    if(req.headers.authorization!=='Basic '+Buffer.from('fixture:fixture').toString('base64')
        || !devices.has(req.headers['x-device-id'])) return reply(401,{});
    const name=req.url.split('/').pop();
    // Real generated Opus audio, not fake recognizer output.
    if(!['pricing.ogg','kimat.ogg','silence.ogg'].includes(name)) return reply(404,{});
    if(name==='pricing.ogg' && req.headers['x-device-id']!=='fixture-device') return reply(403,{});
    const audio=readFileSync('/fixtures/'+name);
    res.writeHead(200,{'Content-Type':'application/octet-stream','Content-Length':audio.length});
    return res.end(audio);
  }
  if(req.url!=='/send/message'||req.method!=='POST') return reply(404,{});
  requests++;
  if(req.headers.authorization!=='Basic '+Buffer.from('fixture:fixture').toString('base64')
      || !devices.has(req.headers['x-device-id'])
      || !/^relaywa-[a-f0-9]{64}$/.test(req.headers['idempotency-key']||'')) return reply(401,{});
  let body='';
  for await(const chunk of req) body+=chunk;
  try {
    const data=JSON.parse(body);
    if(typeof data.message!=='string'||!data.message.trim()) return reply(400,{});
    if(req.headers['x-device-id']==='fixture-keyboard'){
      if(data.phone==='919999999999' && data.message.includes('Reminder sent to +15550000002')) {}
      else if(data.phone==='15550000002' && !data.message.includes('Fixture') && /reorder|reminder|stock|order/i.test(data.message)) {}
      else if(data.phone!=='15550000002')return reply(400,{});
      else if(data.message==='Fixture keyboard price')keyword++;
      else if(data.message.includes('microphone on your phone keyboard')&&data.message.includes('https://wa.me/919999999999?text=pricing'))fallback++;
      else return reply(400,{});
    } else if(req.headers['x-device-id']==='fixture-voice-hi'){
      if(data.phone!=='15550000002'||data.message!=='Fixture Hindi price details') return reply(400,{});
      voiceHi++;
    } else if(data.phone==='15550000003') return reply(200,{code:'SUCCESS',results:{}}); // false positive
    else if(data.phone==='123456789012345@lid') {
      if(!data.message.includes('Fixture price details')) return reply(400,{});
      lid++;
    } else if(data.phone==='15550000002') {
      if(data.message.includes('Fixture price details')) keyword++;
      else if(data.message==='Fixture bilingual Hindi details') voiceMixed++;
      else if(data.message==='Thanks for your message. Could you share a little more about what you need?') fallback++;
      else return reply(400,{});
    } else return reply(400,{});
    accepted++;
    return reply(200,{code:'SUCCESS',results:{message_id:'fixture-provider-'+accepted}});
  } catch { return reply(400,{}); }
}).listen(3000,'0.0.0.0');
