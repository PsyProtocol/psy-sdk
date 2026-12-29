const fs = require('node:fs')
const { dirname, join } = require('node:path')

// Each rename is atomic. A failed batch restores already published files in reverse order.
// Callers control the output directories and must serialize builds targeting the same files.
function writeGeneratedFiles(outputs) {
  const entries = outputs.map(({ path, data }) => {
    const old = fs.lstatSync(path, { throwIfNoEntry: false })
    if (old && (!old.isFile() || old.nlink !== 1)) throw new Error('Unsafe generated file: ' + path)
    return { path, data, old }
  })
  const published = []
  try {
    for (const entry of entries) {
      if (entry.data === null && !entry.old) continue
      // Only clean up directories this invocation successfully created.
      entry.dir = fs.mkdtempSync(join(dirname(entry.path), '.generate-'))
      entry.backup = join(entry.dir, 'old')
      if (entry.data === null) continue
      entry.next = join(entry.dir, 'new')
      fs.writeFileSync(entry.next, entry.data, { flag: 'wx', mode: entry.old?.mode })
      if (entry.old) fs.copyFileSync(entry.path, entry.backup, fs.constants.COPYFILE_FICLONE)
    }
    for (const entry of entries) {
      if (!entry.dir) continue
      if (entry.data === null) fs.renameSync(entry.path, entry.backup)
      else fs.renameSync(entry.next, entry.path)
      published.push(entry)
    }
  } catch (error) {
    const failures = []
    for (const entry of published.reverse()) {
      try {
        if (entry.old) fs.renameSync(entry.backup, entry.path)
        else fs.unlinkSync(entry.path)
      } catch (restoreError) {
        entry.keep = true
        failures.push(new Error('Failed to restore ' + entry.path + ', retained ' + entry.dir, { cause: restoreError }))
      }
    }
    if (failures.length) throw new AggregateError([error, ...failures], 'Generated file rollback failed')
    throw error
  } finally {
    for (const entry of entries) {
      if (!entry.dir || entry.keep) continue
      try {
        fs.rmSync(entry.dir, { recursive: true, force: true })
      } catch (error) {
        process.emitWarning('Could not clean generated files in ' + entry.dir + ': ' + error.message)
      }
    }
  }
}

module.exports = { writeGeneratedFiles }
