export const timebaseOptions = [
  { value: '0.00001', label: '10 µs/格' },
  { value: '0.00002', label: '20 µs/格' },
  { value: '0.00005', label: '50 µs/格' },
  { value: '0.0001', label: '100 µs/格' },
  { value: '0.0002', label: '200 µs/格' },
  { value: '0.0005', label: '500 µs/格' },
  { value: '0.001', label: '1 ms/格' },
  { value: '0.002', label: '2 ms/格' },
  { value: '0.005', label: '5 ms/格' },
  { value: '0.01', label: '10 ms/格' },
  { value: '0.02', label: '20 ms/格' },
  { value: '0.05', label: '50 ms/格' },
  { value: '0.1', label: '100 ms/格' },
  { value: '0.2', label: '200 ms/格' },
  { value: '0.5', label: '500 ms/格' },
  { value: '1', label: '1 s/格' },
]

export interface PlotRange {
  min: number
  max: number
}
