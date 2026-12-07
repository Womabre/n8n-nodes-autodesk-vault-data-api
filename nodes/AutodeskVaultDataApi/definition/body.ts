import {
	GenericValue,
	IDataObject,
	IExecuteSingleFunctions,
	IHttpRequestOptions,
	NodeOperationError,
} from 'n8n-workflow';

/** Field values a body builder asked for, keyed by field name. */
export type FieldValues = Record<string, unknown>;

/**
 * Builds a request body from field values. The operation definition that uses
 * it must declare every field in `reads`, so the body can never depend on a
 * field the operation does not show.
 */
export interface BodyBuilder {
	/**
	 * The fields the body is built from, each with the value to use when the
	 * field is not set. `undefined` means the field must be set.
	 */
	reads: Record<string, unknown>;
	/**
	 * Returns the body. An object is merged into the body the request's field
	 * map already built; an array (of objects or plain values) is sent as the
	 * whole body.
	 * Call `fail` when the input cannot make a valid request; it shows the
	 * message as a node error and does not return.
	 */
	build(values: FieldValues, fail: (message: string) => never): BuiltBody;
}

/** What a body builder returns: an object to merge, or a whole array body. */
export type BuiltBody = IDataObject | IDataObject[] | GenericValue[];

/**
 * Declares a body builder whose `build` can read only the fields listed in
 * `reads`: any other name is a type error.
 */
export function defineBody<Field extends string>(builder: {
	reads: Record<Field, unknown>;
	build(values: Record<Field, unknown>, fail: (message: string) => never): BuiltBody;
}): BodyBuilder {
	return builder;
}

/**
 * A resource locator field comes back as `{ __rl, mode, value }`; a body is
 * built from the ID it holds. Any other value is returned as it is.
 */
export function locatorValue(value: unknown): unknown {
	if (value && typeof value === 'object' && '__rl' in value && 'value' in value) {
		return (value as { value: unknown }).value;
	}
	return value;
}

/** The preSend action that reads a builder's fields and sets the body. */
export function bodyPreSend(builder: BodyBuilder) {
	return async function buildBody(
		this: IExecuteSingleFunctions,
		requestOptions: IHttpRequestOptions,
	): Promise<IHttpRequestOptions> {
		const values: FieldValues = {};
		for (const [name, fallback] of Object.entries(builder.reads)) {
			const value =
				fallback === undefined
					? this.getNodeParameter(name)
					: this.getNodeParameter(name, fallback);
			values[name] = locatorValue(value);
		}

		const fail = (message: string): never => {
			throw new NodeOperationError(this.getNode(), message);
		};
		const built = builder.build(values, fail);

		const existing = requestOptions.body;
		requestOptions.body =
			Array.isArray(built) || !existing || typeof existing !== 'object'
				? built
				: { ...(existing as IDataObject), ...built };
		return requestOptions;
	};
}
