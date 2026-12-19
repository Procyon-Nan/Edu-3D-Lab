import { REPORT_FORMATS } from '@edu/contracts'
import mammoth from 'mammoth'

export async function reportText(file: Blob): Promise<string> {
  const format = REPORT_FORMATS.find(({ mime }) => mime === file.type)
  if (!format) throw new Error('实验报告的存储格式无法识别')
  if (format.extension !== '.docx') return file.text()
  const result = await mammoth.extractRawText({ buffer: Buffer.from(await file.arrayBuffer()) })
  return result.value.trim()
}
