import assert from 'node:assert/strict'
import { candidate } from './commons.mjs'
const normalize = name => name.toLowerCase().trim()
const info = {
  url: 'https://upload.wikimedia.org/wikipedia/commons/a/ab/Test_dish.jpg',
  width: 900, thumbwidth: 400, thumbheight: 240, mime: 'image/jpeg',
  extmetadata: { Artist: { value: '<b>Example</b>' }, LicenseShortName: { value: 'CC BY-SA 4.0' } },
}
const page = { title: 'File:Test dish.jpg', categories: [{ title: 'Category:Turkish cuisine' }] }
const match = changes => candidate({ ...page, imageinfo: [{ ...info, ...changes }] }, 'Test dish', normalize)
assert.deepEqual(match({}), {
  name: 'Test dish', author: 'Example', license: 'CC BY-SA 4.0',
  path: 'a/ab/Test_dish.jpg', thumbnail: true,
})
assert.equal(match({ thumbwidth: 50 }), undefined)
assert.equal(match({ extmetadata: {} }), undefined)
assert.equal(match({ mime: 'image/svg+xml' }), undefined)
assert.equal(match({ extmetadata: { ...info.extmetadata, LicenseShortName: { value: 'Fair use' } } }), undefined)
assert.equal(candidate({ ...page, imageinfo: [info] }, 'Other dish', normalize), undefined)
