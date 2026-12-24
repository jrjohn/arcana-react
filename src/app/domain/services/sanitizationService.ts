// =============================================================================
// Sanitization Service
// =============================================================================

/**
 * Sanitization utilities for cleaning user input
 */
export const sanitizationService = {
  /**
   * Clean single- or multi-line text before it is stored or sent.
   * Removes invisible control characters and outer whitespace; every printable
   * character (including & < > ' ") is kept as typed. Output escaping is React's
   * job, so escaping here would show entities to the user.
   */
  sanitizeText(input: string): string {
    if (!input) return ''
    // Keeps tab, line feed and carriage return
    // eslint-disable-next-line no-control-regex
    return input.replaceAll(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g, '').trim()
  },

  /**
   * Escape text for use inside an HTML string.
   * Do not use it for values rendered through JSX or stored: React already
   * escapes text, so the entities would become visible.
   */
  sanitizeHtml(input: string): string {
    if (!input) return ''

    const div = document.createElement('div')
    div.textContent = input
    return div.innerHTML
  },

  /**
   * Trim and normalize whitespace
   */
  normalizeWhitespace(input: string): string {
    if (!input) return ''
    return input.trim().replaceAll(/\s+/g, ' ')
  },

  /**
   * Sanitize email (lowercase and trim)
   */
  sanitizeEmail(email: string): string {
    if (!email) return ''
    return email.trim().toLowerCase()
  },

  /**
   * Sanitize name (capitalize first letter of each word)
   */
  sanitizeName(name: string): string {
    if (!name) return ''
    return this.normalizeWhitespace(name)
      .split(' ')
      .map((word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
      .join(' ')
  },

  /**
   * Sanitize URL: returns an http(s) URL or a root-relative path, or '' when the
   * input is anything else (another scheme, or not parseable as a URL).
   * A missing protocol becomes https.
   */
  sanitizeUrl(url: string): string {
    if (!url) return ''
    // Browsers ignore tabs and line breaks inside URLs, so drop them before checking
    const cleaned = this.sanitizeText(url).replaceAll(/[\t\n\r]/g, '')
    if (!cleaned) return ''

    // Root-relative path ("/a.png"), but not protocol-relative ("//host")
    if (/^\/(?![/\\])/.test(cleaned)) return cleaned

    let candidate = cleaned
    if (cleaned.startsWith('//')) {
      candidate = `https:${cleaned}`
    } else if (!/^https?:\/\//i.test(cleaned)) {
      // "name:" is a scheme unless a port number follows ("localhost:3000")
      if (/^[a-z][a-z\d+.-]*:(?!\d+(?:[/?#]|$))/i.test(cleaned)) return ''
      candidate = `https://${cleaned}`
    }

    return URL.canParse(candidate) ? candidate : ''
  },

  /**
   * Remove dangerous characters from string
   */
  removeDangerousChars(input: string): string {
    if (!input) return ''
    // Remove null bytes, control characters, and common injection characters
    // eslint-disable-next-line no-control-regex
    return input.replaceAll(/[\u0000-\u001F\u007F<>'"`;\\]/g, '')
  },

  /**
   * Sanitize for SQL-like contexts (escape quotes)
   */
  escapeQuotes(input: string): string {
    if (!input) return ''
    return input.replaceAll("'", "''").replaceAll('"', String.raw`\"`)
  },

  /**
   * Sanitize search query
   */
  sanitizeSearchQuery(query: string): string {
    if (!query) return ''
    // Remove special regex characters and trim
    return this.normalizeWhitespace(query).replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`)
  },

  /**
   * Generate initials from name
   */
  getInitials(firstName: string, lastName: string): string {
    const first = firstName?.trim().charAt(0).toUpperCase() || ''
    const last = lastName?.trim().charAt(0).toUpperCase() || ''
    return `${first}${last}`
  },

  /**
   * Format full name
   */
  formatFullName(firstName: string, lastName: string): string {
    return [firstName, lastName]
      .filter(Boolean)
      .map((name) => name?.trim())
      .join(' ')
  },

  /**
   * Truncate string with ellipsis
   */
  truncate(input: string, maxLength: number): string {
    if (!input) return ''
    if (input.length <= maxLength) return input
    return `${input.slice(0, maxLength - 3)}...`
  },

  /**
   * Sanitize object recursively
   */
  sanitizeObject<T extends Record<string, unknown>>(obj: T): T {
    const sanitized = { ...obj } as Record<string, unknown>

    for (const key in sanitized) {
      const value = sanitized[key]
      if (typeof value === 'string') {
        sanitized[key] = this.sanitizeHtml(value)
      } else if (value && typeof value === 'object' && !Array.isArray(value)) {
        sanitized[key] = this.sanitizeObject(value as Record<string, unknown>)
      }
    }

    return sanitized as T
  },
}
