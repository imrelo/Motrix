export class Utf8Encoder {
  encode(value = '') {
    const encoded = encodeURIComponent(String(value).replace(/[\uD800-\uDFFF]/g, (character, offset, source) => {
      const code = character.charCodeAt(0)
      if (code <= 0xDBFF && /[\uDC00-\uDFFF]/.test(source[offset + 1] || '')) return character
      if (code >= 0xDC00 && /[\uD800-\uDBFF]/.test(source[offset - 1] || '')) return character
      return '\uFFFD'
    }))
    const result = []
    for (let index = 0; index < encoded.length; index++) {
      if (encoded[index] === '%') {
        result.push(Number.parseInt(encoded.slice(index + 1, index + 3), 16))
        index += 2
      } else result.push(encoded.charCodeAt(index))
    }
    return new Uint8Array(result)
  }
}

export class Utf8Decoder {
  decode(value = new Uint8Array()) {
    const bytes = value instanceof ArrayBuffer ? new Uint8Array(value) : new Uint8Array(value.buffer, value.byteOffset, value.byteLength)
    let encoded = ''
    for (const byte of bytes) encoded += `%${byte.toString(16).padStart(2, '0')}`
    try { return decodeURIComponent(encoded) } catch { throw new Error('Invalid UTF-8 source response.') }
  }
}

const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
export function createURLAdapter(NativeURL) {
  function BrowserURL(value, base) {
    const input = String(value)
    if (base === undefined && !/^[A-Za-z][A-Za-z\d+.-]*:/.test(input)) throw new Error('An absolute source URL is required.')
    // Bridge URL của host cần base hợp lệ kể cả khi input đã là URL tuyệt đối.
    const target = new NativeURL(input, base === undefined ? 'https://streamfree.vip/' : String(base))
    return new Proxy(target, {
      get(url, key) {
        if (key === 'href') return url.toString()
        if (key === 'search') return new NativeURL(url.toString(), 'https://streamfree.vip/').search
        const result = Reflect.get(url, key)
        return typeof result === 'function' ? result.bind(url) : result
      },
    })
  }
  return BrowserURL
}

export function encodeBase64(value) {
  const bytes = Array.from(String(value), character => character.charCodeAt(0))
  if (bytes.some(byte => byte > 255)) throw new Error('Base64 input must contain bytes.')
  let output = ''
  for (let index = 0; index < bytes.length; index += 3) {
    const bits = (bytes[index] << 16) | ((bytes[index + 1] || 0) << 8) | (bytes[index + 2] || 0)
    output += alphabet[(bits >>> 18) & 63] + alphabet[(bits >>> 12) & 63] + (index + 1 < bytes.length ? alphabet[(bits >>> 6) & 63] : '=') + (index + 2 < bytes.length ? alphabet[bits & 63] : '=')
  }
  return output
}

export function decodeBase64(value) {
  const input = String(value).replace(/[\t\n\r ]/g, '')
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(input) || input.length % 4 === 1 || (input.includes('=') && input.length % 4 !== 0)) throw new Error('Invalid Base64 data.')
  let bits = 0, count = 0, output = ''
  for (const character of input.replace(/=+$/, '')) {
    bits = (bits << 6) | alphabet.indexOf(character)
    count += 6
    if (count >= 8) { count -= 8; output += String.fromCharCode((bits >>> count) & 255) }
  }
  return output
}

export function entropyProvider(value) {
  const bytes = new Uint8Array(value)
  let offset = 0
  const provider = {
    getRandomValues(target) {
      if (!ArrayBuffer.isView(target) || /Float|DataView/.test(Object.prototype.toString.call(target))) throw new Error('An integer typed array is required.')
      if (offset + target.byteLength > bytes.length) throw new Error('Resolver entropy pool exhausted.')
      new Uint8Array(target.buffer, target.byteOffset, target.byteLength).set(bytes.subarray(offset, offset + target.byteLength))
      offset += target.byteLength
      return target
    },
    randomUUID() {
      const uuid = provider.getRandomValues(new Uint8Array(16))
      uuid[6] = (uuid[6] & 15) | 64
      uuid[8] = (uuid[8] & 63) | 128
      const text = Array.from(uuid, byte => byte.toString(16).padStart(2, '0')).join('')
      return `${text.slice(0, 8)}-${text.slice(8, 12)}-${text.slice(12, 16)}-${text.slice(16, 20)}-${text.slice(20)}`
    },
  }
  return provider
}
