import { fireEvent, render, screen } from '@testing-library/react'
import { StatusBadge, statusTone } from '../StatusBadge'
import { Button } from './Button'
import { SourceTag } from './SourceTag'
import { App } from '../../app/App'

test('status badge keeps the original value as visible text', () => {
  render(<StatusBadge value="GATE_CLOSE_REQUIRED" />)
  expect(screen.getByText('GATE CLOSE REQUIRED')).toBeInTheDocument()
})

test('status tones are semantic and unknown values stay neutral', () => {
  expect(statusTone('PASS')).toBe('ok')
  expect(statusTone('FAULT')).toBe('bad')
  expect(statusTone('REJECTS_PRESENT')).toBe('warn')
  expect(statusTone('UNKNOWN')).toBe('neutral')
  expect(statusTone('SOMETHING_NEW')).toBe('neutral')
})

test('source tag always spells out the source', () => {
  render(<><SourceTag source="simulator" /><SourceTag source="hardware" /></>)
  expect(screen.getByText('SIMULATOR')).toBeInTheDocument()
  expect(screen.getByText('HARDWARE')).toBeInTheDocument()
})

test('button defaults to type=button and respects disabled', () => {
  render(<Button disabled>Start</Button>)
  const b = screen.getByRole('button', { name: 'Start' })
  expect(b).toHaveAttribute('type', 'button')
  expect(b).toBeDisabled()
})

test('navigation drawer opens, closes on Escape, and nav still switches pages', () => {
  render(<App />)
  const open = screen.getByRole('button', { name: 'Open navigation' })
  fireEvent.click(open)
  expect(open).toHaveAttribute('aria-expanded', 'true')
  fireEvent.keyDown(window, { key: 'Escape' })
  expect(open).toHaveAttribute('aria-expanded', 'false')
  fireEvent.click(screen.getByRole('button', { name: /Live State/ }))
  expect(screen.getByRole('heading', { name: 'Live State' })).toBeInTheDocument()
})

test('sidebar footer shows device data only, never development-phase text', () => {
  render(<App />)
  expect(screen.queryByText(/Phase \d/)).not.toBeInTheDocument()
  expect(screen.getByText('No device connected')).toBeInTheDocument()
})

test('source toggle keeps its accessible names and pressed state', () => {
  render(<App />)
  expect(screen.getByRole('button', { name: 'Simulator' })).toHaveAttribute('aria-pressed', 'true')
  fireEvent.click(screen.getByRole('button', { name: 'Hardware' }))
  expect(screen.getByRole('button', { name: 'Hardware' })).toHaveAttribute('aria-pressed', 'true')
  expect(screen.getByRole('button', { name: 'Simulator' })).toHaveAttribute('aria-pressed', 'false')
})
