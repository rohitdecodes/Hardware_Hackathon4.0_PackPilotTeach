/** U7: keyboard and screen-reader navigation of the app shell. */
import { act, fireEvent, render, screen } from '@testing-library/react'
import { App } from './App'

test('skip link targets the focusable main content', () => {
  render(<App />)
  const skip = screen.getByRole('link', { name: 'Skip to main content' })
  expect(skip).toHaveAttribute('href', '#main-content')
  const main = screen.getByRole('main')
  expect(main).toHaveAttribute('id', 'main-content')
  expect(main).toHaveAttribute('tabindex', '-1')
})

test('choosing a page moves focus to the page content', async () => {
  render(<App />)
  const nav = screen.getByRole('complementary', { name: 'Primary' }).querySelectorAll<HTMLButtonElement>('nav button')
  const batches = [...nav].find((b) => b.textContent?.includes('Recent Batches'))!
  batches.focus()
  await act(async () => { fireEvent.click(batches); await new Promise((r) => requestAnimationFrame(() => r(null))) })
  expect(screen.getByRole('heading', { level: 1, name: 'Recent Batches' })).toBeInTheDocument()
  expect(document.activeElement).toBe(screen.getByRole('main'))
})

test('navigation drawer: focus moves in on open and back to the menu button on Escape', async () => {
  render(<App />)
  const open = screen.getByRole('button', { name: 'Open navigation' })
  await act(async () => { fireEvent.click(open) })
  expect(open).toHaveAttribute('aria-expanded', 'true')
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Close navigation' }))
  await act(async () => { fireEvent.keyDown(window, { key: 'Escape' }) })
  expect(open).toHaveAttribute('aria-expanded', 'false')
  expect(document.activeElement).toBe(open)
})
