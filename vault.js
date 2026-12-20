// Loaded only by the trusted extension worker and the backup UI.
// All records use fresh nonces. Protection keys are session-only.
(() => {
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  const bytes = (value) => Uint8Array.from(atob(value), ch => ch.charCodeAt(0));
  function base64(array) {
    let result = '';
    for (let i = 0; i < array.length; i += 16384) {
      result += String.fromCharCode(...array.subarray(i, i + 16384));
    }
    return btoa(result);
  }
  function salt() {
    return base64(crypto.getRandomValues(new Uint8Array(16)));
  }
  async function derive(passphrase, encodedSalt) {
    if (typeof passphrase !== 'string' || !passphrase) throw Error('Enter a passphrase.');
    const random = bytes(encodedSalt);
    if (random.length !== 16) throw Error('Invalid vault salt.');
    const material = await crypto.subtle.importKey(
      'raw', encoder.encode(passphrase), 'PBKDF2', false, ['deriveBits']
    );
    const bits = await crypto.subtle.deriveBits({
      name: 'PBKDF2', hash: 'SHA-256', iterations: 600000, salt: random,
    }, material, 256);
    return base64(new Uint8Array(bits));
  }
  function keyFor(encoded, usage) {
    return crypto.subtle.importKey('raw', bytes(encoded), { name: 'AES-GCM' }, false, [usage]);
  }
  async function seal(data, key) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const result = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv }, await keyFor(key, 'encrypt'), encoder.encode(JSON.stringify(data))
    );
    return { iv: base64(iv), ciphertext: base64(new Uint8Array(result)) };
  }
  async function open(blob, key) {
    try {
      const result = await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: bytes(blob.iv) }, await keyFor(key, 'decrypt'), bytes(blob.ciphertext)
      );
      return JSON.parse(decoder.decode(result));
    } catch {
      throw Error('Incorrect passphrase or unreadable encrypted data.');
    }
  }
  globalThis.tgVault = { salt, derive, seal, open };
})();
