// Samsung 2022 runs Chromium 85. Keep these additions scoped to the TV document.
if (!Object.hasOwn) Object.defineProperty(Object, 'hasOwn', {
  value: (object,key) => Object.prototype.hasOwnProperty.call(object,key), configurable:true, writable:true
});
if (!Array.prototype.at) Object.defineProperty(Array.prototype, 'at', {
  value(index) {
    const i=Math.trunc(index)||0;
    return this[i<0?this.length+i:i];
  }, configurable:true, writable:true
});
