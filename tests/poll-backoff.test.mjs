import pb from '../poll-backoff.js';import assert from 'assert';
const now=1000000000;
assert.equal(pb.computePollBackoff('hidden',14,now,{nowMs:now}).intervalsMs.kakao,60000);
assert.equal(pb.computePollBackoff('visible',3,now-3600000,{nowMs:now}).multiplier,3);
assert.equal(pb.computePollBackoff('hidden',3,0,{nowMs:now,instantReply:true}).multiplier,1);
console.log('pass');
