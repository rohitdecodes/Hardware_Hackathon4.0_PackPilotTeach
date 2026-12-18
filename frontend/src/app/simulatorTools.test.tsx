/** U6: simulator tools are labelled as simulator-only; Reset fault / Purge wording unchanged. */
import { fireEvent, render, screen, within } from '@testing-library/react'
import { App } from './App'

test('simulator tools carry a simulator-only label and keep their controls', () => {
  render(<App />)
  fireEvent.click(screen.getByRole('button', { name: /Simulator tools/ }))
  const tools = screen.getByRole('group', { name: 'Simulator tools' })
  expect(tools).toHaveTextContent('SIMULATOR ONLY — acts on the simulated device')
  expect(within(tools).getByRole('button', { name: 'Reset fault' })).toBeInTheDocument()
  expect(within(tools).getByRole('button', { name: 'Purge' })).toBeInTheDocument()
  expect(within(tools).getByLabelText('Fault scenario')).toBeInTheDocument()
  expect(tools).toHaveTextContent('Neither is available for hardware.')
})
