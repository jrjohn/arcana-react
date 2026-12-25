// =============================================================================
// User Validator
// =============================================================================

import { APP_CONSTANTS } from '@/app/core/constants/app.constants'
import { sanitizationService } from '../services/sanitizationService'
import type { User, CreateUserDto, UpdateUserDto, UserValidationErrors } from '../entities/user.model'

/**
 * Validate a person's name in any script. Length counts characters, not UTF-16 units.
 */
function validateName(value: string | undefined | null, label: string): string | null {
  const { NAME_MIN_LENGTH, NAME_MAX_LENGTH, NAME_PATTERN, SINGLE_CHARACTER_NAME_PATTERN } =
    APP_CONSTANTS.VALIDATION
  const name = value?.trim() ?? ''
  const length = Array.from(name).length
  if (length === 0) {
    return `${label} is required`
  }
  if (length < NAME_MIN_LENGTH && !SINGLE_CHARACTER_NAME_PATTERN.test(name)) {
    return `${label} must be at least ${NAME_MIN_LENGTH} characters`
  }
  if (length > NAME_MAX_LENGTH) {
    return `${label} must be less than ${NAME_MAX_LENGTH} characters`
  }
  if (!NAME_PATTERN.test(name)) {
    return `${label} contains invalid characters`
  }
  return null
}

/**
 * User field validation
 */
export const userValidator = {
  /**
   * Validate first name
   */
  validateFirstName(value: string | undefined | null): string | null {
    return validateName(value, 'First name')
  },

  /**
   * Validate last name
   */
  validateLastName(value: string | undefined | null): string | null {
    return validateName(value, 'Last name')
  },

  /**
   * Validate email
   */
  validateEmail(value: string | undefined | null): string | null {
    if (!value || value.trim().length === 0) {
      return 'Email is required'
    }
    if (!APP_CONSTANTS.VALIDATION.EMAIL_PATTERN.test(value.trim())) {
      return 'Please enter a valid email address'
    }
    return null
  },

  /**
   * Validate avatar URL
   */
  validateAvatar(value: string | undefined | null): string | null {
    if (!value || value.trim().length === 0) {
      return null // Avatar is optional
    }
    if (
      !APP_CONSTANTS.VALIDATION.URL_PATTERN.test(value.trim()) ||
      !sanitizationService.sanitizeUrl(value)
    ) {
      return 'Please enter a valid URL'
    }
    return null
  },

  /**
   * Validate entire user for creation
   */
  validateCreate(dto: CreateUserDto): UserValidationErrors {
    return {
      firstName: this.validateFirstName(dto.firstName),
      lastName: this.validateLastName(dto.lastName),
      email: this.validateEmail(dto.email),
      avatar: this.validateAvatar(dto.avatar),
    }
  },

  /**
   * Validate entire user for update
   */
  validateUpdate(dto: UpdateUserDto): UserValidationErrors {
    const errors: UserValidationErrors = {}

    if (dto.firstName !== undefined) {
      errors.firstName = this.validateFirstName(dto.firstName)
    }
    if (dto.lastName !== undefined) {
      errors.lastName = this.validateLastName(dto.lastName)
    }
    if (dto.email !== undefined) {
      errors.email = this.validateEmail(dto.email)
    }
    if (dto.avatar !== undefined) {
      errors.avatar = this.validateAvatar(dto.avatar)
    }

    return errors
  },

  /**
   * Check if validation errors object has any errors
   */
  hasErrors(errors: UserValidationErrors): boolean {
    return Object.values(errors).some((error) => error !== null && error !== undefined)
  },

  /**
   * Get first error message from validation errors
   */
  getFirstError(errors: UserValidationErrors): string | null {
    const firstError = Object.values(errors).find(
      (error) => error !== null && error !== undefined
    )
    return firstError ?? null
  },

  /**
   * Validate a single field by name
   */
  validateField(
    fieldName: keyof UserValidationErrors,
    value: string | undefined | null
  ): string | null {
    switch (fieldName) {
      case 'firstName':
        return this.validateFirstName(value)
      case 'lastName':
        return this.validateLastName(value)
      case 'email':
        return this.validateEmail(value)
      case 'avatar':
        return this.validateAvatar(value)
      default:
        return null
    }
  },
}

/**
 * Type guard to check if object is a valid User
 */
export function isValidUser(obj: unknown): obj is User {
  if (!obj || typeof obj !== 'object') {
    return false
  }

  const user = obj as Record<string, unknown>

  return (
    typeof user.id === 'string' &&
    typeof user.email === 'string' &&
    typeof user.firstName === 'string' &&
    typeof user.lastName === 'string' &&
    (user.avatar === undefined || typeof user.avatar === 'string') &&
    user.createdAt instanceof Date &&
    user.updatedAt instanceof Date
  )
}
