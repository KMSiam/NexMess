import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import MarkdownRenderer from '../MarkdownRenderer'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

describe('MarkdownRenderer', () => {
  let container: HTMLDivElement
  let root: Root

  beforeEach(() => {
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(() => {
    act(() => {
      root.unmount()
    })
    container.remove()
    document.body.innerHTML = ''
  })

  it('renders clickable safe markdown and bare HTTP links with rel=noopener noreferrer', () => {
    act(() => {
      root.render(
        <MarkdownRenderer
          text={
            '🔗 **Sources:** [TCB Daily Report](https://tcb.gov.bd/prices) and https://example.com/bazaar.'
          }
        />
      )
    })

    const links = Array.from(container.querySelectorAll('a'))
    expect(links).toHaveLength(2)
    expect(links[0].textContent).toBe('TCB Daily Report')
    expect(links[0].getAttribute('href')).toBe('https://tcb.gov.bd/prices')
    expect(links[0].getAttribute('target')).toBe('_blank')
    expect(links[0].getAttribute('rel')).toBe('noopener noreferrer')

    expect(links[1].getAttribute('href')).toBe('https://example.com/bazaar')
  })

  it('does not render unsafe javascript: or data: links as anchors', () => {
    act(() => {
      root.render(
        <MarkdownRenderer text={'[Click](javascript:alert(1)) and [Bad](data:text/html,hi)'} />
      )
    })

    expect(container.querySelectorAll('a')).toHaveLength(0)
    expect(container.textContent).toContain('javascript:alert(1)')
  })
})
