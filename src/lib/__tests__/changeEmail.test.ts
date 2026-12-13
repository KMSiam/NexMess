import { describe, it, expect } from 'vitest'
import { changeEmailSchema, validateForm } from '../validation/schemas'
import en from '../../locales/en.json'
import bn from '../../locales/bn.json'

describe('Change Email Validation & Edge Cases', () => {
  it('accepts valid trimmed newEmail and currentPassword', () => {
    const res = validateForm(changeEmailSchema, {
      newEmail: '  new.member@example.com  ',
      currentPassword: 'Password123',
    })

    expect(res.success).toBe(true)
    if (res.success) {
      expect(res.data.newEmail).toBe('new.member@example.com')
      expect(res.data.currentPassword).toBe('Password123')
    }
  })

  it('rejects empty or whitespace-only newEmail', () => {
    const emptyRes = validateForm(changeEmailSchema, {
      newEmail: '',
      currentPassword: 'Password123',
    })
    expect(emptyRes.success).toBe(false)
    if (!emptyRes.success) {
      expect(emptyRes.errors.newEmail).toBe('Email is required')
    }

    const whitespaceRes = validateForm(changeEmailSchema, {
      newEmail: '   ',
      currentPassword: 'Password123',
    })
    expect(whitespaceRes.success).toBe(false)
    if (!whitespaceRes.success) {
      expect(whitespaceRes.errors.newEmail).toBe('Email is required')
    }
  })

  it('rejects malformed email addresses', () => {
    const invalidEmails = ['not-an-email', 'user@', '@example.com', 'user@domain']
    for (const newEmail of invalidEmails) {
      const res = validateForm(changeEmailSchema, {
        newEmail,
        currentPassword: 'Password123',
      })
      expect(res.success).toBe(false)
      if (!res.success) {
        expect(res.errors.newEmail).toBe('Please enter a valid email address')
      }
    }
  })

  it('rejects newEmail exceeding 255 characters', () => {
    const localPart = 'a'.repeat(245)
    const longEmail = `${localPart}@example.com` // 257 chars
    const res = validateForm(changeEmailSchema, {
      newEmail: longEmail,
      currentPassword: 'Password123',
    })

    expect(res.success).toBe(false)
    if (!res.success) {
      expect(res.errors.newEmail).toBe('Email cannot exceed 255 characters')
    }
  })

  it('accepts newEmail up to 255 characters', () => {
    const localPart = 'a'.repeat(60)
    const domainLabel = 'b'.repeat(60)
    const domain = `${domainLabel}.${domainLabel}.${'c'.repeat(60)}.com` // 187 chars -> total 248 <= 255
    const validEmail = `${localPart}@${domain}`
    expect(validEmail.length).toBeLessThanOrEqual(255)

    const res = validateForm(changeEmailSchema, {
      newEmail: validEmail,
      currentPassword: 'Password123',
    })
    expect(res.success).toBe(true)
  })

  it('rejects empty currentPassword and passwords exceeding 72 characters', () => {
    const emptyPwd = validateForm(changeEmailSchema, {
      newEmail: 'user@example.com',
      currentPassword: '',
    })
    expect(emptyPwd.success).toBe(false)
    if (!emptyPwd.success) {
      expect(emptyPwd.errors.currentPassword).toBe('Current password is required')
    }

    const longPwd = validateForm(changeEmailSchema, {
      newEmail: 'user@example.com',
      currentPassword: 'p'.repeat(73),
    })
    expect(longPwd.success).toBe(false)
    if (!longPwd.success) {
      expect(longPwd.errors.currentPassword).toBe('Password cannot exceed 72 characters')
    }

    const maxPwd = validateForm(changeEmailSchema, {
      newEmail: 'user@example.com',
      currentPassword: 'p'.repeat(72),
    })
    expect(maxPwd.success).toBe(true)
  })

  it('preserves exact whitespace in currentPassword without trimming', () => {
    const res = validateForm(changeEmailSchema, {
      newEmail: 'user@example.com',
      currentPassword: ' pass with spaces ',
    })
    expect(res.success).toBe(true)
    if (res.success) {
      expect(res.data.currentPassword).toBe(' pass with spaces ')
    }
  })

  it('has matching EN and BN locale keys for change email UI and emailChanged notifications', () => {
    expect(Object.keys(bn.settings.profileSection).sort()).toEqual(
      Object.keys(en.settings.profileSection).sort()
    )
    expect(en.notifications.items.emailChangedTitle).toBeTruthy()
    expect(bn.notifications.items.emailChangedTitle).toBeTruthy()
    expect(en.notifications.items.emailChangedBody).toContain('{{user}}')
    expect(en.notifications.items.emailChangedBody).toContain('{{mess}}')
    expect(bn.notifications.items.emailChangedBody).toContain('{{user}}')
    expect(bn.notifications.items.emailChangedBody).toContain('{{mess}}')
  })
})
