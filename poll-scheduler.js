(function(root){'use strict';
function create(opts){var base=opts.baseMs||3000,timer=null,running=false,inFlight=false,instantUntil=0;
var nowFn=opts.nowFn||function(){return Date.now();};
var setT=opts.setTimeoutFn||setTimeout,clearT=opts.clearTimeoutFn||clearTimeout;
function delay(){if(opts.killSwitch||nowFn()<instantUntil)return base;
try{var d=opts.backoffFn?opts.backoffFn():base;return (typeof d==='number'&&isFinite(d)&&d>0)?Math.min(d,60000):base;}catch(e){return base;}}
function schedule(){if(!running||inFlight)return;if(timer)clearT(timer);timer=setT(run,delay());}
function run(){timer=null;if(!running||inFlight)return;inFlight=true;
var done=function(){inFlight=false;schedule();};
try{var r=opts.tick();if(r&&r.then)r.then(done,done);else done();}catch(e){done();}}
return{start:function(){running=true;schedule();},stop:function(){running=false;if(timer)clearT(timer);timer=null;},
kick:function(){if(timer)clearT(timer);timer=null;run();},
instantReply:function(ttl){instantUntil=nowFn()+(ttl||90000);if(running&&!inFlight)schedule();}};}
var api={createPollScheduler:create};
if(typeof module==='object'&&module.exports)module.exports=api;else root.PollScheduler=api;
}(typeof window!=='undefined'?window:{}));
