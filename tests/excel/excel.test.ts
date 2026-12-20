import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import ExcelJS from 'exceljs'
import { buildExcelExportFileName } from '../../src/shared/excelExport'
import { buildStyledExcelBuffer } from '../../src/main/services/excel/export'
import { readExcelBuffer } from '../../src/main/services/excel/read'
import {
  buildPreview,
  buildProcessStatBlocks,
  filterRows,
  generateSheetData,
  layoutBlocksToMatrix,
  parseSheet,
} from '../../src/renderer/features/excel/pipeline'
import type {
  ExcelFile,
  ExcelSheet,
} from '../../src/renderer/features/excel/types'
import { describe, it } from 'vitest'

describe('Excel 预览管线与导出', () => {
  const doubleHeaderSheet = (): ExcelSheet => ({
    name: 'S1',
    data: [
      [
        'RunID',
        'WaferID',
        '线别',
        '不良项',
        '制绒',
        '',
        '碱抛',
        '',
        '丝网印刷',
        '',
      ],
      [
        '',
        '',
        '',
        '',
        '进站时间',
        '设备ID',
        '进站时间',
        '设备ID',
        '进站时间',
        '设备',
      ],
      ['R1', 'W1', 'L1', 'D1', 't1', 'EQ_B', 't2', 'JP_1', 't3', 'YS_1'],
      ['R2', 'W2', 'L2', 'D1', 't1', 'EQ_A', 't2', '', 't3', 'YS_1'],
      ['R3', 'W3', 'L1', 'D2', 't1', 'EQ_A', 't2', 'JP_2', 't3', 'YS_2'],
      ['', '', '', '', '', '', '', '', '', ''],
    ],
    rowCount: 6,
    colCount: 10,
  })

  const singleHeaderSheet = (): ExcelSheet => ({
    name: 'Single',
    data: [
      [
        'WaferID',
        '线别',
        '等级',
        '不良项',
        '制绒进站时间',
        '制绒设备ID',
        '丝网印刷进站时间',
        '丝网印刷设备',
      ],
      ['W1', 'B01', 'A', '顶齿印', 't1', 'ZR_2', 't2', 'YS_1'],
      ['W2', 'B02', 'A', '顶齿印', 't1', '', 't2', 'YS_1'],
      ['W3', 'B01', 'A', '划伤', 't1', 'ZR_1', 't2', 'YS_2'],
    ],
    rowCount: 4,
    colCount: 8,
  })

  const excelFile = (sheets: ExcelSheet[]): ExcelFile =>
    ({
      id: 'f1',
      name: 'x.xlsx',
      size: '1 KB',
      uploadTime: '',
      status: 'completed',
      sheets,
    }) as unknown as ExcelFile

  it('excel: 双行与单行表头自动识别、保留全部工序且跳过全空行', async () => {
    const dbl = parseSheet(doubleHeaderSheet())
    assert.equal(dbl.headerMode, 'double')
    assert.deepEqual([...dbl.lines], ['L1', 'L2'])
    assert.deepEqual([...dbl.defects], ['D1', 'D2'])
    assert.deepEqual(
      dbl.processes.map((p) => p.name),
      ['制绒', '碱抛', '丝网印刷'],
    )
    assert.equal(dbl.rows.length, 3)
    assert.deepEqual(dbl.rows[0].devices, ['EQ_B', 'JP_1', 'YS_1'])
    assert.deepEqual(dbl.rows[1].devices, ['EQ_A', '', 'YS_1'])

    const sgl = parseSheet(singleHeaderSheet())
    assert.equal(sgl.headerMode, 'single')
    assert.deepEqual([...sgl.lines], ['B01', 'B02'])
    assert.deepEqual([...sgl.defects], ['顶齿印', '划伤'])
    assert.deepEqual(
      sgl.processes.map((p) => p.name),
      ['制绒', '丝网印刷'],
    )
    assert.equal(sgl.rows.length, 3)
    assert.deepEqual(sgl.rows[1].devices, ['', 'YS_1'])

    const small = parseSheet({ ...doubleHeaderSheet(), rowCount: 2 })
    assert.equal(small.processes.length, 0)
    assert.equal(small.lines.size, 0)
  })

  it('excel: 纯函数组合过滤满足交换律', async () => {
    const parsed = parseSheet(doubleHeaderSheet())
    const lineThenDefect = filterRows(
      filterRows(parsed.rows, { selectedLines: ['L1'] }),
      { selectedDefects: ['D2'] },
    )
    const defectThenLine = filterRows(
      filterRows(parsed.rows, { selectedDefects: ['D2'] }),
      { selectedLines: ['L1'] },
    )
    const combined = filterRows(parsed.rows, {
      selectedLines: ['L1'],
      selectedDefects: ['D2'],
    })

    assert.deepEqual(lineThenDefect, defectThenLine)
    assert.deepEqual(lineThenDefect, combined)
    assert.equal(combined.length, 1)
    assert.equal(combined[0].waferId, 'W3')
  })

  it('excel: 工序统计块排序、(空白) 规则与垂直/水平排列', async () => {
    const parsed = parseSheet(doubleHeaderSheet())
    const blocks = buildProcessStatBlocks(parsed.processes, parsed.rows)

    assert.equal(blocks.length, 3)
    // 制绒无空白：不生成 (空白) 行，机台按字母升序
    assert.deepEqual(blocks[0], {
      processName: '制绒',
      items: [
        { device: 'EQ_A', count: 2 },
        { device: 'EQ_B', count: 1 },
      ],
      total: 3,
    })
    // 碱抛有 1 条空白：(空白) 固定在普通机台之后、总计之前
    assert.deepEqual(blocks[1], {
      processName: '碱抛',
      items: [
        { device: 'JP_1', count: 1 },
        { device: 'JP_2', count: 1 },
        { device: '(空白)', count: 1 },
      ],
      total: 3,
    })

    // 垂直排列（每列 2 个）：列 0 = 制绒 + 空行 + 碱抛；列 1 = 丝网印刷
    const vertical = layoutBlocksToMatrix(blocks, {
      direction: 'vertical',
      groupSize: 2,
    })
    assert.equal(vertical[0].length, 5)
    assert.deepEqual(vertical[0], ['制绒', '数量', '', '丝网印刷', '数量'])
    assert.deepEqual(vertical[3], ['总计', 3, '', '总计', 3])
    assert.deepEqual(vertical[4], ['', '', '', '', ''])
    assert.deepEqual(vertical[5], ['碱抛', '数量', '', '', ''])
    assert.deepEqual(vertical[9], ['总计', 3, '', '', ''])

    // 水平排列（每行 2 个）：行优先分列 + 列内紧排
    // 列 0 = 制绒(0..3) + 空1行(4) + 丝网印刷(5..8)；列 1 = 碱抛(0..4)
    const horizontal = layoutBlocksToMatrix(blocks, {
      direction: 'horizontal',
      groupSize: 2,
    })
    assert.equal(horizontal[0].length, 5)
    assert.deepEqual(horizontal[0], ['制绒', '数量', '', '碱抛', '数量'])
    assert.deepEqual(horizontal[3], ['总计', 3, '', '(空白)', 1])
    assert.deepEqual(horizontal[4], ['', '', '', '总计', 3])
    assert.deepEqual(horizontal[5], ['丝网印刷', '数量', '', '', ''])
    assert.deepEqual(horizontal[8], ['总计', 3, '', '', ''])

    assert.deepEqual(generateSheetData([], 'S1'), {
      name: 'S1',
      data: [],
      rowCount: 0,
      colCount: 0,
    })
  })

  it('excel: 首次加载全选、清空任一维度返回空结果与空值行保留', async () => {
    const none = buildPreview({
      file: null,
      lines: new Set(),
      defects: new Set(),
      selectedLines: [],
      selectedDefects: [],
    })

    assert.deepEqual(none.sheet, {
      name: '',
      data: [],
      rowCount: 0,
      colCount: 0,
    })

    const first = buildPreview({
      file: excelFile([doubleHeaderSheet()]),
      lines: new Set(),
      defects: new Set(),
      selectedLines: [],
      selectedDefects: [],
    })

    assert.deepEqual(first.nextSelectedLines, ['L1', 'L2'])
    assert.deepEqual(first.nextSelectedDefects, ['D1', 'D2'])
    assert.deepEqual(first.allLines, new Set(['L1', 'L2']))
    // 默认垂直每列 3 个：3 个工序全在一列
    assert.equal(first.sheet.colCount, 2)
    assert.deepEqual(first.sheet.data[0], ['制绒', '数量'])

    const clearedBoth = buildPreview({
      file: excelFile([doubleHeaderSheet()]),
      lines: new Set(['L1', 'L2']),
      defects: new Set(['D1', 'D2']),
      selectedLines: [],
      selectedDefects: [],
    })

    assert.equal(clearedBoth.nextSelectedLines, undefined)
    assert.equal(clearedBoth.nextSelectedDefects, undefined)
    assert.equal(clearedBoth.hasProcessStructure, true)
    assert.equal(clearedBoth.sheet.data.length, 0)

    const clearedLinesOnly = buildPreview({
      file: excelFile([doubleHeaderSheet()]),
      lines: new Set(['L1', 'L2']),
      defects: new Set(['D1', 'D2']),
      selectedLines: [],
      selectedDefects: ['D1'],
    })
    assert.equal(clearedLinesOnly.hasProcessStructure, true)
    assert.equal(clearedLinesOnly.sheet.data.length, 0)

    const clearedDefectsOnly = buildPreview({
      file: excelFile([doubleHeaderSheet()]),
      lines: new Set(['L1', 'L2']),
      defects: new Set(['D1', 'D2']),
      selectedLines: ['L1'],
      selectedDefects: [],
    })
    assert.equal(clearedDefectsOnly.hasProcessStructure, true)
    assert.equal(clearedDefectsOnly.sheet.data.length, 0)

    const picked = buildPreview({
      file: excelFile([doubleHeaderSheet()]),
      lines: new Set(['L1', 'L2']),
      defects: new Set(['D1', 'D2']),
      selectedLines: ['L1'],
      selectedDefects: ['D1'],
      layout: { direction: 'horizontal', groupSize: 4 },
    })
    assert.equal(picked.hasProcessStructure, true)
    assert.deepEqual(picked.sheet.data[0], [
      '制绒',
      '数量',
      '',
      '碱抛',
      '数量',
      '',
      '丝网印刷',
      '数量',
    ])
    assert.deepEqual(picked.sheet.data[1], [
      'EQ_B',
      1,
      '',
      'JP_1',
      1,
      '',
      'YS_1',
      1,
    ])
    assert.deepEqual(picked.sheet.data[2], [
      '总计',
      1,
      '',
      '总计',
      1,
      '',
      '总计',
      1,
    ])

    // 全选维度时保留线别为空的行，确保全量总计一致
    const withBlankLine: ExcelSheet = {
      name: 'BlankLine',
      data: [
        ['WaferID', '线别', '不良项', '制绒进站时间', '制绒设备ID'],
        ['W1', 'L1', 'D1', 't1', 'EQ1'],
        ['W2', '', 'D1', 't1', 'EQ2'],
      ],
      rowCount: 3,
      colCount: 5,
    }
    const fullWithBlank = buildPreview({
      file: excelFile([withBlankLine]),
      lines: new Set(['L1']),
      defects: new Set(['D1']),
      selectedLines: ['L1'],
      selectedDefects: ['D1'],
    })
    assert.deepEqual(fullWithBlank.sheet.data[3], ['总计', 2])
  })

  it('excel: 多工作表按 sheetIndex 切换、非制程表识别与首尾空格裁剪匹配', async () => {
    const coverSheet: ExcelSheet = {
      name: '汇总说明',
      data: [
        ['报表日期', '2026-11-28'],
        ['备注', '仅供内部汇总'],
      ],
      rowCount: 2,
      colCount: 2,
    }
    const secondSheet: ExcelSheet = {
      name: '二车间明细',
      data: [
        ['WaferID', '线别', '不良项', '退火', ''],
        ['', '', '', '进站时间', '设备ID'],
        ['W9', ' L3 ', ' D9 ', 't1', ' EQ9 '],
      ],
      rowCount: 3,
      colCount: 5,
    }
    const multiFile = excelFile([coverSheet, secondSheet])

    const coverPreview = buildPreview({
      file: multiFile,
      sheetIndex: 0,
      lines: new Set(),
      defects: new Set(),
      selectedLines: [],
      selectedDefects: [],
    })
    assert.equal(coverPreview.hasProcessStructure, false)
    assert.equal(coverPreview.sheet.data.length, 0)
    assert.equal(coverPreview.allLines.size, 0)

    const secondPreview = buildPreview({
      file: multiFile,
      sheetIndex: 1,
      lines: new Set(),
      defects: new Set(),
      selectedLines: [],
      selectedDefects: [],
    })
    assert.equal(secondPreview.hasProcessStructure, true)
    assert.equal(secondPreview.sheet.name, '二车间明细')
    assert.deepEqual(secondPreview.nextSelectedLines, ['L3'])
    assert.deepEqual(secondPreview.nextSelectedDefects, ['D9'])
    assert.deepEqual(secondPreview.sheet.data, [
      ['退火', '数量'],
      ['EQ9', 1],
      ['总计', 1],
    ])

    const filteredWithTrim = buildPreview({
      file: multiFile,
      sheetIndex: 1,
      lines: new Set(['L3']),
      defects: new Set(['D9']),
      selectedLines: ['L3'],
      selectedDefects: ['D9'],
    })
    assert.deepEqual(filteredWithTrim.sheet.data[1], ['EQ9', 1])

    const fallbackOutOfBounds = buildPreview({
      file: multiFile,
      sheetIndex: 99,
      lines: new Set(),
      defects: new Set(),
      selectedLines: [],
      selectedDefects: [],
    })
    assert.equal(fallbackOutOfBounds.hasProcessStructure, false)
  })

  it('Excel 预览管线: 工序过滤支持剔除工序块、清空返回空表及旧历史缺省全选', () => {
    const file: ExcelFile = {
      id: 'proc-filter-test',
      name: 'proc.xlsx',
      size: '1 KB',
      uploadTime: '2026-12-05',
      status: 'completed',
      sheets: [
        {
          name: 'sheet1',
          data: [
            ['RunID', '线别', '不良项', '制绒', '', '扩散', ''],
            ['', '', '', '进站时间', '设备ID', '进站时间', '设备ID'],
            ['R1', 'L1', '划伤', 't1', 'ZR-01', 't2', 'KS-01'],
            ['R2', 'L1', '脏污', 't1', 'ZR-02', 't2', 'KS-01'],
          ],
          rowCount: 4,
          colCount: 7,
        },
      ],
    }

    // 首次加载（selectedProcesses: null）默认全选全部工序
    const initial = buildPreview({
      file,
      lines: new Set(),
      defects: new Set(),
      selectedLines: [],
      selectedDefects: [],
      selectedProcesses: null,
    })
    assert.deepEqual(initial.allProcesses, ['制绒', '扩散'])
    assert.deepEqual(initial.nextSelectedProcesses, ['制绒', '扩散'])
    const initialFlat = initial.sheet.data.flat().map(String)
    assert.ok(initialFlat.includes('制绒'))
    assert.ok(initialFlat.includes('扩散'))

    // 仅保留「扩散」，移除「制绒」工序块，且设备统计仍严格对齐「扩散」而非错位到「制绒」
    const onlyKs = buildPreview({
      file,
      lines: initial.allLines,
      defects: initial.allDefects,
      selectedLines: ['L1'],
      selectedDefects: ['划伤', '脏污'],
      selectedProcesses: ['扩散'],
    })
    assert.deepEqual(onlyKs.sheet.data, [
      ['扩散', '数量'],
      ['KS-01', 2],
      ['总计', 2],
    ])

    // 清空工序返回空表
    const emptyProc = buildPreview({
      file,
      lines: initial.allLines,
      defects: initial.allDefects,
      selectedLines: ['L1'],
      selectedDefects: ['划伤', '脏污'],
      selectedProcesses: [],
    })
    assert.equal(emptyProc.sheet.data.length, 0)
  })

  it('Excel 预览管线: 无名工序单行表头支持简码众数推断、空列兜底与重名去重', () => {
    const sheet: ExcelSheet = {
      name: 'sheet1',
      data: [
        [
          'RunID',
          'WaferID',
          '线别',
          '不良项',
          '进站时间',
          '设备ID',
          '进站时间',
          '设备ID',
          '进站时间',
          '设备ID',
          '进站时间',
          '设备',
        ],
        [
          'R1',
          'W1',
          'L1',
          '划伤',
          't1',
          '101_01_02_ZR_SL_A01',
          't2',
          '101_02_02_PY_ZD_A02',
          't3',
          '',
          't4',
          '101_03_02_ZR_SL_A03',
        ],
        [
          'R2',
          'W2',
          'L1',
          '脏污',
          't1',
          '101_01_02_ZR_SL_A02',
          't2',
          '101_02_02_DH_A02',
          't3',
          '101_01_02_999_A01',
          't4',
          '101_04_02_ZR_SL_A04',
        ],
        [
          'R3',
          'W3',
          'L2',
          '划伤',
          't1',
          '101_01_02_ZR_SL_A01',
          't2',
          '101_02_02_PY_ZD_A03',
          't3',
          'SHORT-DEV',
          't4',
          '101_04_02_ZR_SL_A04',
        ],
      ],
      rowCount: 4,
      colCount: 12,
    }

    const parsed = parseSheet(sheet)
    assert.equal(parsed.headerMode, 'single-anonymous')
    assert.deepEqual(
      parsed.processes.map((p) => p.name),
      ['ZR', 'PY', '工序3', 'ZR (2)'],
    )
    assert.equal(parsed.rows.length, 3)

    const file: ExcelFile = {
      id: 'anon-single-test',
      name: 'anon.xlsx',
      size: '1 KB',
      uploadTime: '2026-12-05',
      status: 'completed',
      sheets: [sheet],
    }
    const initialPreview = buildPreview({
      file,
      lines: new Set(),
      defects: new Set(),
      selectedLines: [],
      selectedDefects: [],
      selectedProcesses: null,
    })
    assert.equal(initialPreview.hasProcessStructure, true)
    assert.deepEqual(initialPreview.allProcesses, [
      'ZR',
      'PY',
      '工序3',
      'ZR (2)',
    ])

    const filteredPreview = buildPreview({
      file,
      lines: initialPreview.allLines,
      defects: initialPreview.allDefects,
      selectedLines: Array.from(initialPreview.allLines),
      selectedDefects: Array.from(initialPreview.allDefects),
      selectedProcesses: ['ZR (2)'],
    })
    assert.deepEqual(filteredPreview.sheet.data, [
      ['ZR (2)', '数量'],
      ['101_03_02_ZR_SL_A03', 1],
      ['101_04_02_ZR_SL_A04', 2],
      ['总计', 3],
    ])
  })

  it('Excel 样本夹具: docs/samples/excel 三类真实文件端到端解析校验', async () => {
    const loadSampleFile = async (filename: string): Promise<ExcelFile> => {
      const fullPath = join(process.cwd(), 'docs/samples/excel', filename)
      assert.ok(existsSync(fullPath), `样本文件缺失: ${fullPath}`)
      const buf = await readFile(fullPath)
      const sheets = await readExcelBuffer(buf)
      return {
        id: filename,
        name: filename,
        size: `${buf.byteLength} B`,
        uploadTime: '2026-12-05',
        status: 'completed',
        sheets,
      }
    }

    // 1. 标准单行表头样本
    const singleFile = await loadSampleFile('single-header.xlsx')
    const singleParsed = parseSheet(singleFile.sheets[0])
    assert.equal(singleParsed.headerMode, 'single')
    assert.equal(singleParsed.processes.length, 12)
    assert.ok(singleParsed.rows.length > 0)
    // 透视结果页（Sheet2）不应被误识别为原始工序表
    assert.equal(parseSheet(singleFile.sheets[1]).headerMode, null)

    // 2. 双行表头样本
    const doubleFile = await loadSampleFile('double-header.xlsx')
    const doubleParsed = parseSheet(doubleFile.sheets[0])
    assert.equal(doubleParsed.headerMode, 'double')
    assert.equal(doubleParsed.processes.length, 12)
    assert.equal(parseSheet(doubleFile.sheets[1]).headerMode, null)

    // 3. 无名工序单行表头样本（双行表头删去首行工序名的变体）
    const variantFile = await loadSampleFile('single-anonymous-header.xlsx')
    const variantParsed = parseSheet(variantFile.sheets[0])
    assert.equal(variantParsed.headerMode, 'single-anonymous')
    assert.deepEqual(
      variantParsed.processes.map((p) => p.name),
      [
        'ZR',
        'PY',
        'DH',
        'BSG',
        'POLY',
        'TH',
        'BPF',
        'PSG',
        'ALD',
        'ZM',
        'BM',
        'YS',
      ],
    )
    assert.equal(variantParsed.rows.length, doubleParsed.rows.length)

    // 变体与双行原表生成的各工序块设备分布与总计必须完全一致
    const doubleBlocks = buildProcessStatBlocks(
      doubleParsed.processes,
      doubleParsed.rows,
    )
    const variantBlocks = buildProcessStatBlocks(
      variantParsed.processes,
      variantParsed.rows,
    )
    assert.equal(variantBlocks.length, doubleBlocks.length)
    for (let i = 0; i < doubleBlocks.length; i++) {
      assert.equal(variantBlocks[i].total, doubleBlocks[i].total)
      assert.deepEqual(variantBlocks[i].items, doubleBlocks[i].items)
    }

    const variantPreview = buildPreview({
      file: variantFile,
      lines: new Set(),
      defects: new Set(),
      selectedLines: [],
      selectedDefects: [],
      selectedProcesses: null,
    })
    assert.equal(variantPreview.hasProcessStructure, true)
    assert.equal(variantPreview.allProcesses.length, 12)
  })

  it('Excel 导出: 本地时间文件名格式与非法字符清理', () => {
    const fixed = new Date(2026, 11, 5, 18, 8, 30)
    assert.equal(
      buildExcelExportFileName('sheet1', fixed),
      'sheet1-20261205-180830.xlsx',
    )
    assert.equal(
      buildExcelExportFileName('Sheet:1/2*?', fixed),
      'Sheet_1_2__-20261205-180830.xlsx',
    )
    assert.equal(
      buildExcelExportFileName('   ', fixed),
      'sheet-20261205-180830.xlsx',
    )
  })

  it('Excel 导出: ExcelJS 生成带样式工作簿并对齐浅色预览规则', async () => {
    const rows = [
      ['制绒', '数量', '', '硼氧', '数量'],
      ['101_03_02_ZR_SL_A03', 37, '', '101_14_02_PY_ZD_A14', 1200],
      ['总计', 37, '', '总计', 1200],
      ['', '', '', '', ''],
      ['丝网印刷', '数量', '', '', ''],
      ['101_05_02_YS_A05B', 5, '', '', ''],
      ['总计', 5, '', '', ''],
    ]

    const buf = await buildStyledExcelBuffer(rows, '解析结果')
    assert.ok(buf.byteLength > 0)

    const wb = new ExcelJS.Workbook()
    await wb.xlsx.load(buf as unknown as ArrayBuffer)
    const ws = wb.getWorksheet('解析结果')
    assert.ok(ws, '应包含「解析结果」工作表')

    // 表头行：加粗、微软雅黑 10pt、#F8F9FA 底色、左/右对齐
    const hLeft = ws.getCell('A1')
    const hRight = ws.getCell('B1')
    assert.equal(hLeft.font?.name, 'Microsoft YaHei')
    assert.equal(hLeft.font?.size, 10)
    assert.equal(hLeft.font?.bold, true)
    assert.equal(hLeft.alignment?.horizontal, 'left')
    assert.equal(hRight.alignment?.horizontal, 'right')
    assert.equal(
      hLeft.fill?.type === 'pattern' ? hLeft.fill.fgColor?.argb : undefined,
      'FFF8F9FA',
    )
    assert.equal(hLeft.border?.top?.color?.argb, 'FFDEE2E6')
    assert.equal(hLeft.border?.bottom?.color?.argb, 'FFDEE2E6')

    // 数据行：非加粗、数量列右对齐且带 #,##0 格式
    const dLeft = ws.getCell('A2')
    const dRight = ws.getCell('E2')
    assert.equal(dLeft.font?.bold, undefined)
    assert.equal(dRight.value, 1200)
    assert.equal(dRight.numFmt, '#,##0')
    assert.equal(dRight.alignment?.horizontal, 'right')
    assert.equal(dLeft.border?.bottom?.color?.argb, 'FFDEE2E6')

    // 总计行：加粗、顶边框 #CED4DA、底边框 #DEE2E6
    const tLeft = ws.getCell('A3')
    const tRight = ws.getCell('B3')
    assert.equal(tLeft.font?.bold, true)
    assert.equal(tLeft.border?.top?.color?.argb, 'FFCED4DA')
    assert.equal(tLeft.border?.bottom?.color?.argb, 'FFDEE2E6')
    assert.equal(tRight.numFmt, '#,##0')

    // 分隔行与分隔列：窄尺寸且透明无底色
    assert.equal(ws.getRow(1).height, 22)
    assert.equal(ws.getRow(4).height, 10)
    assert.equal(ws.getCell('C1').fill, undefined)
    assert.equal(ws.getCell('A4').fill, undefined)
    assert.equal(ws.getColumn(3).width, 2.5)
    assert.ok((ws.getColumn(1).width ?? 0) >= 20)
  })

  it('ExcelJS 读取: 超链接非字符串值不丢且裁剪末尾带格式空白行列', async () => {
    const ExcelJS = (await import('exceljs')).default
    const { readExcelBuffer } =
      await import('../../src/main/services/excel/read')

    const wb = new ExcelJS.Workbook()
    const ws = wb.addWorksheet('Test')
    ws.getCell('A1').value = {
      text: {
        richText: [{ text: 'WAFER-' }, { text: '001' }],
      } as unknown as string,
      hyperlink: 'https://example.com',
    }
    ws.getCell('B1').value = {
      text: 12345 as unknown as string,
      hyperlink: 'https://example.com/12345',
    }
    // 模拟用户给第 50 行加了背景色但无内容，不应撑大输出矩阵
    ws.getCell('A50').font = { bold: true }

    const buf = await wb.xlsx.writeBuffer()
    const sheets = await readExcelBuffer(Buffer.from(buf))
    assert.equal(sheets.length, 1)
    assert.equal(sheets[0].rowCount, 1)
    assert.equal(sheets[0].colCount, 2)
    assert.deepEqual(sheets[0].data, [['WAFER-001', '12345']])
  })

  it('ExcelWorkbookSession: 同步解析缓存、旧历史恢复不误写盘且用户筛选才触发同步', async () => {
    const { createExcelSessionStore } =
      await import('../../src/renderer/features/excel/stores/excelSessionStore')
    const { deriveExcelPreview } =
      await import('../../src/renderer/features/excel/pipeline')

    const synced: Array<{
      id: string
      sheetIndex: number
      processes?: string[]
    }> = []
    const store = createExcelSessionStore({
      debounceMs: 0,
      onFilterChanged: (id, filter) => {
        synced.push({
          id,
          sheetIndex: filter.sheetIndex,
          processes: filter.selectedProcesses,
        })
      },
    })

    const sampleFile = {
      id: 'wb-1',
      name: 'test.xlsx',
      size: '10.00 KB',
      uploadTime: '2026-12-11',
      status: 'completed' as const,
      sheets: [
        {
          name: 'Sheet1',
          rowCount: 3,
          colCount: 5,
          data: [
            ['WaferID', '产线', '不良项', '制绒进站时间', '制绒设备ID'],
            ['W1', 'L1', '脏污', '2026-12-10', 'EQ-1'],
            ['W2', 'L2', '划伤', '2026-12-10', 'EQ-2'],
          ],
        },
      ],
    }

    const initialFilter = store.getState().openWorkbook(sampleFile)
    assert.equal(synced.length, 0, '新导入工作簿不触发多余 updateFilter 回写')
    assert.equal(store.getState().hasProcessStructure, true)
    assert.deepEqual(initialFilter.selectedProcesses, ['制绒'])

    // 恢复不含 selectedProcesses 的旧历史记录：同步补齐全选且不触发磁盘回写
    store.getState().restoreWorkbook(sampleFile, {
      sheetIndex: 0,
      selectedLines: ['L1'],
      selectedDefects: ['脏污'],
    })
    assert.equal(synced.length, 0, '恢复旧历史不触发误写盘')
    assert.deepEqual(store.getState().selectedProcesses, ['制绒'])

    const derived = deriveExcelPreview({
      parsed: store.getState().parsedSheet,
      sheetName: 'Sheet1',
      selectedLines: store.getState().selectedLines,
      selectedDefects: store.getState().selectedDefects,
      selectedProcesses: store.getState().selectedProcesses,
    })
    assert.ok(derived.data.length > 0)

    // 用户显式修改筛选：触发同步
    store.getState().setSelectedProcesses([])
    assert.equal(synced.length, 1)
    assert.deepEqual(synced[0].processes, [])

    // 异步序号守卫：clearWorkbook 使在途操作失效
    const seq = store.getState().beginOperation()
    assert.equal(store.getState().isCurrentOperation(seq), true)
    store.getState().clearWorkbook()
    assert.equal(store.getState().isCurrentOperation(seq), false)
    assert.equal(store.getState().file, null)
  })
})
