/**
 * 验证 koffi 能否驱动 Everything SDK（Everything64.dll）。
 * 用法：node scripts/probe-everything-sdk.mjs <Everything64.dll 路径>
 */
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const koffi = require('koffi')

const dllPath = process.argv[2]
if (!dllPath) throw new Error('用法：node probe-everything-sdk.mjs <Everything64.dll>')

const lib = koffi.load(dllPath)

const api = {
  GetMajorVersion: lib.func('void __stdcall Everything_GetMajorVersion()'),
  GetMinorVersion: lib.func('void __stdcall Everything_GetMinorVersion()'),
  GetLastError: lib.func('uint32_t __stdcall Everything_GetLastError()'),
  SetSearchW: lib.func('void __stdcall Everything_SetSearchW(const char16_t *lpString)'),
  SetMax: lib.func('void __stdcall Everything_SetMax(uint32_t dwMax)'),
  SetRequestFlags: lib.func('void __stdcall Everything_SetRequestFlags(uint32_t dwRequestFlags)'),
  QueryW: lib.func('bool __stdcall Everything_QueryW(bool bWait)'),
  GetNumResults: lib.func('uint32_t __stdcall Everything_GetNumResults()'),
  GetTotResults: lib.func('uint32_t __stdcall Everything_GetTotResults()'),
  IsFolderResult: lib.func('bool __stdcall Everything_IsFolderResult(uint32_t dwIndex)'),
  GetResultFullPathNameW: lib.func(
    'uint32_t __stdcall Everything_GetResultFullPathNameW(uint32_t dwIndex, char16_t *wbuf, uint32_t wbuf_size)'
  ),
  GetResultSize: lib.func('bool __stdcall Everything_GetResultSize(uint32_t dwIndex, int64_t *lpSize)'),
  GetResultDateModified: lib.func(
    'bool __stdcall Everything_GetResultDateModified(uint32_t dwIndex, uint32_t *lpDateModified)'
  ),
  Reset: lib.func('void __stdcall Everything_Reset()')
}

console.log('Everything 版本：', api.GetMajorVersion(), '.', api.GetMinorVersion())

api.Reset()
api.SetRequestFlags(0x00000001 | 0x00000002 | 0x00000004 | 0x00000010 | 0x00000040) // FILE_NAME|PATH|SIZE|DATE_MODIFIED|TYPE
api.SetSearchW('test')
api.SetMax(10)

const ok = api.QueryW(true)
const err = api.GetLastError()
console.log('Query 结果：', ok, '错误码：', err)

const num = api.GetNumResults()
const total = api.GetTotResults()
console.log('结果数：', num, '总匹配：', total)

const buf = Buffer.alloc(1024 * 2)
for (let i = 0; i < Math.min(num, 5); i++) {
  const len = api.GetResultFullPathNameW(i, buf, 1024)
  const path = buf.toString('utf16le').slice(0, len)
  const sizeBuf = Buffer.alloc(8)
  const hasSize = api.GetResultSize(i, sizeBuf)
  const size = hasSize ? Number(sizeBuf.readBigInt64LE(0)) : 0
  const ftBuf = Buffer.alloc(8)
  const hasTime = api.GetResultDateModified(i, ftBuf)
  const isFolder = api.IsFolderResult(i)
  console.log(`  [${i}] ${isFolder ? '[目录]' : '[文件]'} ${path}  ${size} B  ${hasTime ? 'mtime=' + ftBuf.readUInt32LE(0) : 'no-mtime'}`)
}

api.Reset()
console.log('完成')
