/** A change the server refused for good (HTTP 4xx). It is kept until the user decides. */
export interface RefusedUserChange {
  type: 'create' | 'update' | 'delete'
  /** Name of the user the change is about, or the id if the name is not known */
  userName: string
  reason: string
}

/** Changes made on this device that the server does not have yet */
export interface UnsentUserChanges {
  waiting: number
  refused: RefusedUserChange[]
}
