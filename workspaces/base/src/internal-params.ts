/**
 * The params of the package's errors that tell the inside of the service: the code that catches
 * an error reads them and the log writes them, but no caller gets them (`internalParams` of
 * `@ErrorDef`), so an answer names neither the e-mail connection of the service nor its driver
 * (the provider or the server behind it). A service that wants one in its answer turns the error
 * into its own. `recipients` says what became of a failed message (`EmailBase.send`).
 */
export const EMAIL_INTERNAL_PARAMS: readonly string[] = ['connection', 'driver', 'recipients'];
