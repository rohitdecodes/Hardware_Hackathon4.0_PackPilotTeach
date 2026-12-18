import { fireEvent, render, screen } from '@testing-library/react'
import { Disclosure } from './Disclosure'
import { Stepper } from './Stepper'
import { KeyValueGrid } from './KeyValueGrid'
import { ProgressBar } from './ProgressBar'
import { PageHeader } from './Panel'
import { ContextChip } from './ContextChip'

test('disclosure is collapsed by default and keeps its content mounted', () => {
  render(<Disclosure title="Commissioning" summary="3 values not measured"><input aria-label="Steps per rev" defaultValue="" /></Disclosure>)
  const toggle = screen.getByRole('button', { name: 'Commissioning' })
  expect(toggle).toHaveAttribute('aria-expanded', 'false')
  expect(toggle).toHaveAccessibleDescription('3 values not measured')
  // Hidden, but still in the DOM: typed values survive collapsing.
  const input = screen.getByLabelText('Steps per rev', { selector: 'input' })
  expect(input).not.toBeVisible()
  fireEvent.click(toggle)
  expect(toggle).toHaveAttribute('aria-expanded', 'true')
  fireEvent.change(input, { target: { value: '200' } })
  fireEvent.click(toggle)
  fireEvent.click(toggle)
  expect(screen.getByLabelText('Steps per rev')).toHaveValue('200')
})

test('stepper spells out every status and marks only the current step', () => {
  render(<Stepper label="Batch setup" steps={[
    { key: 'a', label: 'Select profile', status: 'done', detail: 'M3 hex nut v1' },
    { key: 'b', label: 'Home wheel', status: 'current' },
    { key: 'c', label: 'Create batch', status: 'blocked', detail: 'Home the wheel first' },
    { key: 'd', label: 'Start batch', status: 'pending' },
  ]} />)
  const items = screen.getAllByRole('listitem')
  expect(items).toHaveLength(4)
  expect(items[0]).toHaveTextContent('01Select profileDone · M3 hex nut v1')
  expect(items[1]).toHaveAttribute('aria-current', 'step')
  expect(items[2]).toHaveTextContent('Blocked · Home the wheel first')
  expect(items[3]).toHaveTextContent('Waiting')
  expect(items.filter((li) => li.getAttribute('aria-current'))).toHaveLength(1)
  // Display only: no controls inside.
  expect(screen.queryByRole('button')).not.toBeInTheDocument()
})

test('key-value grid shows "Not reported" instead of empty values', () => {
  render(<KeyValueGrid items={[{ label: 'Firmware', value: 'sim-1.0.0', mono: true }, { label: 'Heartbeat', value: null }, { label: 'Port', value: '' }]} />)
  expect(screen.getByText('sim-1.0.0')).toBeInTheDocument()
  expect(screen.getAllByText('Not reported')).toHaveLength(2)
})

test('progress bar prints counts and exposes them to assistive tech', () => {
  render(<ProgressBar label="Exited" value={9} total={10} inFlight={1} />)
  const bar = screen.getByRole('progressbar', { name: 'Exited' })
  expect(bar).toHaveAttribute('aria-valuenow', '9')
  expect(bar).toHaveAttribute('aria-valuemax', '10')
  expect(bar).toHaveAttribute('aria-valuetext', '9 of 10, 1 in flight')
  expect(screen.getByText(/1 in flight/)).toBeInTheDocument()
})

test('progress bar draws nothing without a target', () => {
  render(<ProgressBar label="Exited" value={0} total={0} />)
  expect(screen.queryByRole('progressbar')).not.toBeInTheDocument()
})

test('page header renders context chips next to the title', () => {
  render(<PageHeader title="Live State" context={<ContextChip label="Batch">SIM-1</ContextChip>} />)
  expect(screen.getByRole('heading', { level: 1, name: 'Live State' })).toBeInTheDocument()
  expect(screen.getByText('SIM-1')).toBeInTheDocument()
})
