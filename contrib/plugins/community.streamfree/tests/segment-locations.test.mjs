import assert from 'node:assert/strict'
import test from 'node:test'
import { isSupportedSegmentLocation } from '../src/vm-player.js'

test('accepts the exact HTTPS segment CDN used by episode 219 Vietsub 4K V2', () => {
  assert.equal(isSupportedSegmentLocation(new URL('https://photos.donghuavip15.com/media/segment.ts?token=fixture')), true)
})

test('keeps existing Vietsub V1 and other reviewed segment CDNs supported', () => {
  for (const host of ['p16-ad-site-sign-sg.tiktokcdn.com', 'p19-ad-site-sign-sg.tiktokcdn.com', 'photos.donghuavip19.com', 'photos.donghuavip16.com', 'photos.donghuavip11.com', 'photos.donghuavip12.com']) {
    assert.equal(isSupportedSegmentLocation(new URL(`https://${host}/media/segment.ts`)), true)
  }
})

test('rejects lookalike, unreviewed, insecure and credentialed segment locations', () => {
  for (const input of [
    'http://photos.donghuavip15.com/media/segment.ts',
    'https://photos.donghuavip15.com.evil.test/media/segment.ts',
    'https://sub.photos.donghuavip15.com/media/segment.ts',
    'https://photos.donghuavip14.com/media/segment.ts',
    'https://photos.donghuavip15.com:8443/media/segment.ts',
    'https://user:pass@photos.donghuavip15.com/media/segment.ts',
  ]) assert.equal(isSupportedSegmentLocation(new URL(input)), false, input)
})
