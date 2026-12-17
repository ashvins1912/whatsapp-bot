import test from 'node:test';
import assert from 'node:assert/strict';
import {validAudioPath, voiceGrammar, selectVoiceRule, recognizeVoice, validateVoiceUrl} from './voiceReply.mjs';
const rules=[
  {id:'1',trigger:'PRICING',reply:'configured price'},
  {id:'2',trigger:'मदद',reply:'configured Hindi support'},
  {id:'3',trigger:'track order',reply:'configured tracking'},
];
const candidate=(text,confidence=.98,language='en',unknown=false)=>({text,confidence,language,unknown});
test('tenant grammar uses normalized configured phrases and scripts only',()=>{
  assert.deepEqual(voiceGrammar([...rules,{trigger:'42'}, {trigger:'हेल्प me'}]),{en:['pricing','track order'],hi:['मदद']});
  assert.throws(()=>voiceGrammar(Array.from({length:101},(_,i)=>({trigger:'x '+String.fromCharCode(97+i%26)+String.fromCharCode(97+Math.floor(i/26))}))));
});
test('voice matching is case insensitive, Unicode normalized, and whole phrase only',()=>{
  assert.equal(selectVoiceRule(rules,[candidate('PrIcInG!')]),rules[0]);
  assert.equal(selectVoiceRule(rules,[candidate('मदद',.99,'hi')]),rules[1]);
  assert.equal(selectVoiceRule(rules,[candidate('track order')]),rules[2]);
  assert.equal(selectVoiceRule(rules,[candidate('do not track order')]),null);
  assert.equal(selectVoiceRule(rules,[candidate('order')]),null);
});
test('strict fuzzy handles one edit in a long English word but not short or weak matches',()=>{
  assert.equal(selectVoiceRule(rules,[candidate('prcing')]),rules[0]);
  assert.equal(selectVoiceRule(rules,[candidate('prcing',.90)]),null);
  assert.equal(selectVoiceRule(rules,[candidate('prxng')]),null);
  assert.equal(selectVoiceRule([{id:'4',trigger:'help',reply:'support'}],[candidate('hell')]),null);
});
test('silence, unknown, low confidence, overlap and conflicting languages fail closed',()=>{
  for(const candidates of [[],[candidate('')],[candidate('pricing',.84)],[candidate('pricing',.99,'en',true)],
    [candidate('[unk] pricing')],[candidate('pricing'),candidate('मदद',.98,'hi')]]) {
    assert.equal(selectVoiceRule(rules,candidates),null);
  }
  assert.equal(selectVoiceRule([...rules,{id:'different',trigger:'pricing',reply:'wrong'}],[candidate('pricing')]),null);
  assert.throws(()=>selectVoiceRule(rules,[candidate('pricing',Infinity)]));
  assert.throws(()=>selectVoiceRule(rules,{}));
  assert.throws(()=>selectVoiceRule(rules,[candidate('pricing'),candidate('pricing')]));
});
test('only relative GOWA OGG media and fixed authenticated recognition destinations are accepted',()=>{
  assert.equal(validAudioPath('statics/media/1740000000-a3b9.ogg'),true);
  for(const p of ['https://evil/a.ogg','/statics/media/a.ogg','statics/media/../a.ogg','statics/media/a.ogg?x=y','statics/media/%2e%2e.ogg','statics/media/a.mp3','statics/media/a.ogg\n',{},null]) assert.equal(validAudioPath(p),false);
  assert.throws(()=>validateVoiceUrl('http://voice:8090/recognize','weak'));
  assert.throws(()=>validateVoiceUrl('http://user:pass@voice/recognize','x'.repeat(32)));
});
test('recognizer sends only scoped grammar and bytes, never external API calls or tenant credentials',async()=>{
  const audio=Buffer.from('OggSfixture');
  const result=await recognizeVoice('http://voice:8090/recognize','x'.repeat(32),audio,rules,
    async(url,opts)=>{
      assert.equal(url,'http://voice:8090/recognize');
      assert.equal(opts.redirect,'error');
      assert.equal(opts.headers['x-voice-secret'],'x'.repeat(32));
      assert.deepEqual(JSON.parse(opts.body),{audio:audio.toString('base64'),grammars:voiceGrammar(rules)});
      return Response.json({candidates:[candidate('pricing')]});
    });
  assert.equal(result,rules[0]);
  await assert.rejects(()=>recognizeVoice('http://voice:8090/recognize','x'.repeat(32),audio,rules,async()=>new Response('',{status:503})));
});
