'use strict';

// Structural diversification happens at build time, never inside a hot callback.
// This raises the cost of a fixed-layout image/template extractor. It is not a
// secret once code is on an executor and is not an authentication boundary.
const lua = require('./kingmor-lua');
module.exports = function createLayout(Cipher, rng) {
  const int = max => rng(4).readUInt32LE(0) % max;
  const order = Cipher.shuffled([1, 2, 3, 4, 5], rng);
  const abi = Cipher.shuffled([0, 1, 2, 3, 4], rng);
  const alphabet = Cipher.shuffled('abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ'.split(''), rng);
  function names(reserved = []) {
    const used = new Set(reserved);
    let serial = 0;
    return function name() {
      let n = serial++, value = '_';
      do { value += alphabet[n % 52]; n = Math.floor(n / 52); } while (n);
      if (used.has(value)) return name();
      used.add(value);
      return value;
    };
  }
  const fieldName = names();
  const fields = Object.fromEntries(['consts','protos','native','nparams','isVararg','maxRegs',
    'updefs','codeRaw','code','proto','required'].map(key => [key, fieldName()]));
  function factory(source) {
    source = source.replace('function(P,U,E,M,H', 'function(' + abi.map(i => ['P','U','E','M','H'][i]).join(','));
    const words = [...new Set(source.match(/\b[A-Za-z_][A-Za-z_0-9]*\b/g))];
    const locals = /^(?:[rsquv]\d+|P|U|E|M|H|K|G|S|F|N|X|T|RG|NX|GM|GR|PC|SEL|PK|fn|pc|values|i|step|limit|init|value|delta|bound|kind|mt|iter|ok|actual)$/;
    const map = {...fields}, name = names(Object.values(fields));
    // Locals are lexical to ONE factory: a build-global counter needlessly
    // made every name longer in large libraries. Reuse short namespaces, while
    // independently shuffling each template's mapping and retaining the shared
    // field schema, varied ABI and encrypted image. No original names survive.
    for (const word of Cipher.shuffled(words.filter(word => locals.test(word)), rng)) map[word] = name();
    return lua.compact(lua.renameOutsideStrings(source, map));
  }
  return {wire: 'KMR2', int, order, abi, fields, factory};
};
