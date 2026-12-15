import ps from '../poll-scheduler.js';import assert from 'assert';
let timers=[];const setT=(fn,ms)=>{timers.push({fn,ms});return timers.length;};
let ticks=0;const s=ps.createPollScheduler({tick:()=>{ticks++;},baseMs:3000,backoffFn:()=>30000,setTimeoutFn:setT,clearTimeoutFn:()=>{},nowFn:()=>1000});
s.start();assert.equal(timers[timers.length-1].ms,30000);
s.instantReply(90000);assert.equal(timers[timers.length-1].ms,3000);
s.kick();assert.equal(ticks,1);s.stop();console.log('pass');
