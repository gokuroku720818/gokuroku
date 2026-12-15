(function(root){'use strict';
function state(ageMin){if(ageMin==null||!isFinite(ageMin)||ageMin<-5)return'unknown';if(ageMin<30)return'fresh';if(ageMin<45)return'warn';if(ageMin<90)return'stale';return'critical';}
var api={state:state};
if(typeof module!=='undefined'&&module.exports)module.exports=api;root.TrendsSla=api;
})(typeof window!=='undefined'?window:this);
