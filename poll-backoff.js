(function(root){'use strict';var BASE={'agent-chat':3000,kakao:20000,dashboard:28000};
function compute(vis,hourKst,lastMs,opts){opts=opts||{};var now=opts.nowMs||0;var mult=1,reason='VISIBLE_DAY',cap=null;
if(opts.instantReply){reason='INSTANT_REPLY';}
else if(vis==='hidden'){mult=10;cap=60000;reason='HIDDEN';}
else if(lastMs&&now-lastMs<=300000){reason='VISIBLE_RECENT';}
else if(hourKst>=1&&hourKst<6){mult=3;reason='NIGHT_IDLE';}
var intervals={};for(var k in BASE){var v=BASE[k]*mult;if(cap&&v>cap)v=cap;intervals[k]=v;}
return{multiplier:mult,reason:reason,intervalsMs:intervals};}
var api={computePollBackoff:compute,BASE_INTERVALS_MS:BASE};
if(typeof module==='object'&&module.exports)module.exports=api;else root.PollBackoff=api;
}(typeof window!=='undefined'?window:{}));
