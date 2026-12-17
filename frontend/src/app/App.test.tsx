import { render, screen } from '@testing-library/react'
import { App } from './App'

test('renders simulator banner and overview', () => {
  render(<App />)
  expect(screen.getByText(/SIMULATOR MODE/)).toBeInTheDocument()
  expect(screen.getByRole('heading', { name: 'Overview' })).toBeInTheDocument()
})
