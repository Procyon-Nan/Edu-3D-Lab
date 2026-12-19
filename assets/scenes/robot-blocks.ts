// 循迹机器人 MicroBlocks 工程：用官方编辑器导出并回读验证的 .ubp 文本。
// 输入 IO34/IO35 为模拟量（0..1023），PWM 输出 IO25/IO32（0..1023），周期 10 ms。
export const robotBlocksUbp = `module main
author unknown
version 1 0
description ''
variables l r '偏差' '修正量' '基准占空比' '比例系数' '左占空比' '右占空比'

script 30 30 {
comment '循迹差速：基准 400，比例 2，周期 10 ms'
}

script 30 190 {
whenStarted
'基准占空比' = 400
'比例系数' = 2
forever {
  l = (analogReadOp 34)
  r = (analogReadOp 35)
  '偏差' = (l - r)
  '修正量' = ((v '偏差') * (v '比例系数'))
  '左占空比' = (minimum 1023 (maximum -1023 ((v '基准占空比') + (v '修正量'))))
  '右占空比' = (minimum 1023 (maximum -1023 ((v '基准占空比') - (v '修正量'))))
  if ((v '左占空比') >= 0) {
    digitalWriteOp 26 true
    digitalWriteOp 27 false
    analogWriteOp 25 (v '左占空比')
  } else {
    digitalWriteOp 26 false
    digitalWriteOp 27 true
    analogWriteOp 25 (0 - (v '左占空比'))
  }
  if ((v '右占空比') >= 0) {
    digitalWriteOp 33 true
    digitalWriteOp 14 false
    analogWriteOp 32 (v '右占空比')
  } else {
    digitalWriteOp 33 false
    digitalWriteOp 14 true
    analogWriteOp 32 (0 - (v '右占空比'))
  }
  waitMillis 10
}
}

`

// robotBlocksUbp 的 UTF-8 Base64，供 ExperimentDesign.programs[].sources.blocks.ubp 使用。
export const robotBlocksProgram = [
  'bW9kdWxlIG1haW4KYXV0aG9yIHVua25vd24KdmVyc2lvbiAxIDAKZGVzY3JpcHRpb24gJycKdmFyaWFibGVzIGwgciAn5YGP5beu',
  'JyAn5L+u5q2j6YePJyAn5Z+65YeG5Y2g56m65q+UJyAn5q+U5L6L57O75pWwJyAn5bem5Y2g56m65q+UJyAn5Y+z5Y2g56m65q+U',
  'JwoKc2NyaXB0IDMwIDMwIHsKY29tbWVudCAn5b6q6L+55beu6YCf77ya5Z+65YeGIDQwMO+8jOavlOS+iyAy77yM5ZGo5pyfIDEw',
  'IG1zJwp9CgpzY3JpcHQgMzAgMTkwIHsKd2hlblN0YXJ0ZWQKJ+WfuuWHhuWNoOepuuavlCcgPSA0MDAKJ+avlOS+i+ezu+aVsCcg',
  'PSAyCmZvcmV2ZXIgewogIGwgPSAoYW5hbG9nUmVhZE9wIDM0KQogIHIgPSAoYW5hbG9nUmVhZE9wIDM1KQogICflgY/lt64nID0g',
  'KGwgLSByKQogICfkv67mraPph48nID0gKCh2ICflgY/lt64nKSAqICh2ICfmr5Tkvovns7vmlbAnKSkKICAn5bem5Y2g56m65q+U',
  'JyA9IChtaW5pbXVtIDEwMjMgKG1heGltdW0gLTEwMjMgKCh2ICfln7rlh4bljaDnqbrmr5QnKSArICh2ICfkv67mraPph48nKSkp',
  'KQogICflj7PljaDnqbrmr5QnID0gKG1pbmltdW0gMTAyMyAobWF4aW11bSAtMTAyMyAoKHYgJ+WfuuWHhuWNoOepuuavlCcpIC0g',
  'KHYgJ+S/ruato+mHjycpKSkpCiAgaWYgKCh2ICflt6bljaDnqbrmr5QnKSA+PSAwKSB7CiAgICBkaWdpdGFsV3JpdGVPcCAyNiB0',
  'cnVlCiAgICBkaWdpdGFsV3JpdGVPcCAyNyBmYWxzZQogICAgYW5hbG9nV3JpdGVPcCAyNSAodiAn5bem5Y2g56m65q+UJykKICB9',
  'IGVsc2UgewogICAgZGlnaXRhbFdyaXRlT3AgMjYgZmFsc2UKICAgIGRpZ2l0YWxXcml0ZU9wIDI3IHRydWUKICAgIGFuYWxvZ1dy',
  'aXRlT3AgMjUgKDAgLSAodiAn5bem5Y2g56m65q+UJykpCiAgfQogIGlmICgodiAn5Y+z5Y2g56m65q+UJykgPj0gMCkgewogICAg',
  'ZGlnaXRhbFdyaXRlT3AgMzMgdHJ1ZQogICAgZGlnaXRhbFdyaXRlT3AgMTQgZmFsc2UKICAgIGFuYWxvZ1dyaXRlT3AgMzIgKHYg',
  'J+WPs+WNoOepuuavlCcpCiAgfSBlbHNlIHsKICAgIGRpZ2l0YWxXcml0ZU9wIDMzIGZhbHNlCiAgICBkaWdpdGFsV3JpdGVPcCAx',
  'NCB0cnVlCiAgICBhbmFsb2dXcml0ZU9wIDMyICgwIC0gKHYgJ+WPs+WNoOepuuavlCcpKQogIH0KICB3YWl0TWlsbGlzIDEwCn0K',
  'fQoK',
].join('')
