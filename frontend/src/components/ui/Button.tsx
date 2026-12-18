import type { ButtonHTMLAttributes } from 'react'

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'warning' | 'dark'
export type ButtonSize = 'sm' | 'md'

const VARIANTS: Record<ButtonVariant, string> = {
  primary: 'bg-accent text-white border-accent hover:bg-accent-hover hover:border-accent-hover',
  secondary: 'bg-surface text-ink border-line-input hover:bg-sunken',
  ghost: 'bg-transparent text-ink-2 border-transparent hover:bg-neutral-soft hover:text-ink',
  danger: 'bg-bad text-white border-bad hover:bg-[#912018] hover:border-[#912018]',
  warning: 'bg-warn text-white border-warn hover:bg-[#93370d] hover:border-[#93370d]',
  dark: 'bg-[#1f2937] text-white border-[#1f2937] hover:bg-ink hover:border-ink',
}

const SIZES: Record<ButtonSize, string> = {
  sm: 'h-8 px-3 text-helper gap-1.5',
  md: 'h-9 px-4 text-body gap-2',
}

/** Disabled stays legible (not just faded) so operators can read why a step is unavailable. */
const DISABLED = 'disabled:cursor-not-allowed disabled:bg-neutral-soft disabled:text-ink-3 disabled:border-line disabled:shadow-none'

export function buttonClass(variant: ButtonVariant = 'secondary', size: ButtonSize = 'md', extra = '') {
  return `inline-flex shrink-0 items-center justify-center whitespace-nowrap rounded-control border font-semibold transition-colors ${VARIANTS[variant]} ${SIZES[size]} ${DISABLED} ${extra}`
}

interface Props extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant
  size?: ButtonSize
}

export function Button({ variant = 'secondary', size = 'md', className = '', type = 'button', ...rest }: Props) {
  return <button type={type} className={buttonClass(variant, size, className)} {...rest} />
}
