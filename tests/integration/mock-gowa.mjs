// Synthetic GOWA REST contract; never connects to WhatsApp or the internet.
import http from 'node:http';
let requests=0, accepted=0, keyword=0, fallback=0, lid=0;
http.createServer(async (req,res)=>{
  res.setHeader('Content-Type','application/json');
  const reply=(status,body)=>{res.writeHead(status);res.end(JSON.stringify(body));};
  if(req.url==='/counts') return reply(200,{requests,accepted,keyword,fallback,lid});
  if(req.url==='/health') return reply(200,{ok:true});
  if(req.url!=='/send/message'||req.method!=='POST') return reply(404,{});
  requests++;
  if(req.headers.authorization!=='Basic '+Buffer.from('fixture:fixture').toString('base64')
      || req.headers['x-device-id']!=='fixture-device'
      || !/^relaywa-[a-f0-9]{64}$/.test(req.headers['idempotency-key']||'')) return reply(401,{});
  let body='';
  for await(const chunk of req) body+=chunk;
  try {
    const data=JSON.parse(body);
    if(typeof data.message!=='string'||!data.message.trim()) return reply(400,{});
    if(data.phone==='15550000003') return reply(200,{code:'SUCCESS',results:{}}); // false positive
    if(data.phone==='123456789012345@lid') {
      if(!data.message.includes('Fixture price details')) return reply(400,{});
      lid++;
    } else if(data.phone==='15550000002') {
      if(data.message.includes('Fixture price details')) keyword++;
      else if(data.message==='Thanks for your message. Could you share a little more about what you need?') fallback++;
      else return reply(400,{});
    } else return reply(400,{});
    accepted++;
    return reply(200,{code:'SUCCESS',results:{message_id:'fixture-provider-'+accepted}});
  } catch { return reply(400,{}); }
}).listen(3000,'0.0.0.0');
