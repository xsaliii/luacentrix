import { IconCheck, IconCpu } from '@tabler/icons-react'

export type ReceiptData = {
  file?: string
  inputSize: string
  profile: string
  passes: number | null
  validation: string
  outputSize: string
  ratio: string
  runtime: string
  receipt: string
  sample?: boolean
}

export function BuildReceipt({ data, title = 'Build receipt' }: { data: ReceiptData; title?: string }) {
  const rows: [string, string][] = [
    ['profile', data.profile],
    ['passes', data.passes === null ? 'n/a' : `${data.passes} applied`],
    ['validation', data.validation],
    ['output', `${data.outputSize}  (${data.ratio})`],
    ['runtime', data.runtime],
    ['receipt', data.receipt],
  ]
  return <figure className="build-receipt" aria-label={title}>
    <figcaption className="build-receipt-head">
      {data.file ? <span className="build-receipt-file"><IconCpu size={15} aria-hidden="true" />{data.file}</span> : <span className="build-receipt-file"><IconCpu size={15} aria-hidden="true" />Build receipt</span>}
      <span className="build-receipt-size">{data.inputSize}</span>
      {data.sample && <span className="build-receipt-sample">Sample run</span>}
    </figcaption>
    <dl className="build-receipt-rows">
      {rows.map(([label, value]) => <div className="build-receipt-row" key={label}><dt>{label}</dt><dd className={label === 'validation' && data.validation === 'syntax checked' ? 'receipt-ok' : ''}>{label === 'validation' && data.validation === 'syntax checked' && <IconCheck size={13} aria-hidden="true" />}{value}</dd></div>)}
    </dl>
  </figure>
}
