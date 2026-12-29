import { randomUUID } from 'node:crypto'
import { readFile, rename, rm, writeFile } from 'node:fs/promises'

// Replace a local preference file only after its new contents are written in full.
export class Preference<T> {
  constructor(private path: string, private validate: (value: T) => T) {}
  async get(): Promise<T | null> {
    try { return this.validate(JSON.parse(await readFile(this.path, 'utf8'))) }
    catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null
      throw new Error('无法读取此项配置，请重新填写并保存。')
    }
  }
  async set(input: T | null) {
    if (input === null) {
      await rm(this.path, { force: true })
      return null
    }
    const value = this.validate(input)
    const temp = this.path + '.' + randomUUID()
    try {
      await writeFile(temp, JSON.stringify(value), { mode: 0o600 })
      await rename(temp, this.path)
    } finally {
      await rm(temp, { force: true })
    }
    return value
  }
}
