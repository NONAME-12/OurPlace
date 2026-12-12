import { IndexedMp4 } from './indexed-mp4'
import { errorText } from '../core/model'
let index: IndexedMp4
let queue = Promise.resolve()
self.onmessage = ({ data }) => {
  queue = queue.then(async () => {
    try {
      if (data.op === 'open') index = new IndexedMp4(data.file)
      const value =
        data.op === 'open'
          ? await index.open()
          : data.op === 'seek'
            ? index.reset(data.time)
            : await index.next()
      const transfers = value && 'bytes' in value ? [value.bytes] : []
      self.postMessage({ id: data.id, value }, { transfer: transfers })
    } catch (e) {
      self.postMessage({ id: data.id, error: errorText(e) })
    }
  })
}
