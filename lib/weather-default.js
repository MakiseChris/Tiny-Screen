'use strict';

const defaultCity='北京';
function defaultLocation(city){
  return /^(?:北京市?|beijing)$/i.test(city) ? {city,lat:39.9042,lon:116.4074} : null;
}
module.exports={defaultCity,defaultLocation};
