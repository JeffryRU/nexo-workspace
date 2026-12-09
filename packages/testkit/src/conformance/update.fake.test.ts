import { FakeUpdatePort } from '../fake-update.ts'
import { runUpdateConformance } from './update.ts'

runUpdateConformance('FakeUpdatePort', () => {
  const port = new FakeUpdatePort()
  port.chunkBytes = 16 * 1024
  return {
    port,
    publish: (release) => port.publish(release),
    serve: (url, bytes) => port.serve(url, bytes),
    installed: async (mode, fileName) =>
      port.installed.find((i) => i.mode === mode && i.fileName === fileName)?.bytes,
  }
})
