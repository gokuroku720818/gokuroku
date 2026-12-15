(function(root){'use strict';var KEY='gokuroku_agent_chat_cursors_v1';
function empty(){return{schemaVer:1,latestSeq:0,readCursors:{}};}
function parse(raw){if(!raw)return{ok:true,state:empty()};try{var p=JSON.parse(raw);
if(p.schemaVer!==1||typeof p.latestSeq!=='number'||p.latestSeq<0)return{ok:false,state:empty(),reason:'schema'};
return{ok:true,state:{schemaVer:1,latestSeq:p.latestSeq,readCursors:p.readCursors||{}}};}
catch(e){return{ok:false,state:empty(),reason:'json'};}}
function reconcile(state,serverSeq){if(state.latestSeq>serverSeq)return{resetDetected:true,nextSince:0,state:empty()};
return{resetDetected:false,nextSince:state.latestSeq,state:state};}
function load(ls){try{return parse(ls.getItem(KEY)).state;}catch(e){return empty();}}
function save(state,ls){try{ls.setItem(KEY,JSON.stringify(state));return{ok:true};}catch(e){return{ok:false,error:String(e&&e.name||e)};}}
var api={parseCursorState:parse,reconcileWithServer:reconcile,loadCursorState:load,saveCursorState:save,createEmptyState:empty};
if(typeof module==='object'&&module.exports)module.exports=api;else root.SinceCursorStore=api;
}(typeof window!=='undefined'?window:{}));
