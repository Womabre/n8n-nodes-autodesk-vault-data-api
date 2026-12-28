import {
	IDataObject,
	IExecuteSingleFunctions,
	IHttpRequestOptions,
	NodeOperationError,
} from 'n8n-workflow';
import type { RequestStep } from '../definition/defineOperation';
import { API_BASE } from './constants';

/** The upload session the file-uploads endpoints return after each step. */
interface UploadSession {
	uploadId: string;
	uploadSessionToken: string;
	maxPartSize: number;
}

/**
 * The content to upload. `parts` yields the content in parts of exactly
 * `partSize` bytes, the last one shorter; it is called once, after the
 * session says how large a part may be, so a large file is never held in
 * memory whole.
 */
export interface UploadContent {
	fileName: string;
	parts(partSize: number): AsyncIterable<Buffer>;
}

/** One authenticated call to the Vault Data API, below `/vaults/{vaultId}`. */
export type VaultCall = (
	options: Pick<IHttpRequestOptions, 'method' | 'body' | 'headers'> & { path: string },
) => Promise<unknown>;

/** An upload that failed: the step it failed at and what went wrong. */
export interface UploadFailure {
	step: string;
	cause: unknown;
	/** Whether parts were already sent, so the session cannot be reused. */
	started: boolean;
}

/** Turns a failure into the error to throw; it does not return. */
export type FailUpload = (failure: UploadFailure) => never;

function parsed(body: unknown): IDataObject {
	if (typeof body === 'string') return JSON.parse(body) as IDataObject;
	if (Buffer.isBuffer(body)) return JSON.parse(body.toString('utf8')) as IDataObject;
	return (body ?? {}) as IDataObject;
}

function session(body: unknown): UploadSession {
	const { uploadId, uploadSessionToken, maxPartSize } = parsed(body);
	if (typeof uploadId !== 'string' || typeof uploadSessionToken !== 'string') {
		throw new Error('the upload session response has no uploadId or uploadSessionToken');
	}
	return {
		uploadId,
		uploadSessionToken,
		maxPartSize: typeof maxPartSize === 'number' && maxPartSize > 0 ? maxPartSize : 0,
	};
}

/** Splits an in-memory buffer into parts of `partSize` bytes. */
export function bufferParts(data: Buffer): UploadContent['parts'] {
	return async function* (partSize) {
		for (let offset = 0; offset < data.length; offset += partSize) {
			yield data.subarray(offset, offset + partSize);
		}
	};
}

/** Regroups a stream's chunks, whatever their size, into parts of `partSize` bytes. */
export function streamParts(
	open: () => Promise<AsyncIterable<Buffer | string>>,
): UploadContent['parts'] {
	return async function* (partSize) {
		let pending: Buffer[] = [];
		let pendingLength = 0;
		for await (const chunk of await open()) {
			let rest = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
			while (pendingLength + rest.length >= partSize) {
				const take = partSize - pendingLength;
				yield Buffer.concat([...pending, rest.subarray(0, take)]);
				rest = rest.subarray(take);
				pending = [];
				pendingLength = 0;
			}
			if (rest.length > 0) {
				pending.push(rest);
				pendingLength += rest.length;
			}
		}
		if (pendingLength > 0) yield Buffer.concat(pending);
	};
}

/** Without a maxPartSize from the server, parts stay under this many bytes. */
const FALLBACK_PART_SIZE = 8 * 1024 * 1024;

/**
 * Uploads content through the Vault 2027.2 file upload channel and returns the
 * upload ticket: open a session, send the parts in order from index 0 (each no
 * larger than the session's maxPartSize, each with the session token the last
 * response gave), then complete it.
 *
 * The Filestore upload is append-only, so a failed part is never replayed:
 * the error marks the upload as started, and running the operation again
 * opens a new session.
 *
 * Every failure goes to `fail`, with the step it happened at.
 */
export async function uploadContent(
	call: VaultCall,
	content: UploadContent,
	fail: FailUpload,
): Promise<string> {
	let current: UploadSession;
	try {
		current = session(
			await call({ method: 'POST', path: '/file-uploads', body: { fileName: content.fileName } }),
		);
	} catch (error) {
		return fail({ step: 'opening the upload session', cause: error, started: false });
	}

	let partIndex = 0;
	for await (const part of content.parts(current.maxPartSize || FALLBACK_PART_SIZE)) {
		try {
			current = session(
				await call({
					method: 'PUT',
					path: `/file-uploads/${current.uploadId}/parts/${partIndex}`,
					body: part,
					headers: {
						'Content-Type': 'application/octet-stream',
						'Content-Length': String(part.length),
						'X-Vault-Upload-Session': current.uploadSessionToken,
					},
				}),
			);
		} catch (error) {
			return fail({ step: `uploading part ${partIndex + 1}`, cause: error, started: true });
		}
		partIndex++;
	}

	let uploadTicket: unknown;
	try {
		uploadTicket = parsed(
			await call({
				method: 'POST',
				path: `/file-uploads/${current.uploadId}:complete`,
				headers: { 'X-Vault-Upload-Session': current.uploadSessionToken },
			}),
		).uploadTicket;
	} catch (error) {
		return fail({ step: 'completing the upload', cause: error, started: true });
	}
	if (typeof uploadTicket !== 'string' || uploadTicket === '') {
		return fail({
			step: 'completing the upload',
			cause: new Error('the completed upload has no uploadTicket'),
			started: true,
		});
	}
	return uploadTicket;
}

/** The credential type the node's Authentication Method field selects. */
export function credentialType(context: IExecuteSingleFunctions): string {
	return context.getNodeParameter('authentication') === 'OAuth2'
		? 'autodeskVaultDataOAuth2Api'
		: 'autodeskVaultAccountApi';
}

/**
 * The node's Request Options (Ignore SSL Issues, Proxy, Timeout), which n8n
 * has already copied onto the operation's own request, so the upload calls
 * reach Vault the same way that request does.
 */
function connectionOptions(requestOptions: IHttpRequestOptions): Partial<IHttpRequestOptions> {
	const { skipSslCertificateValidation, proxy, timeout } = requestOptions;
	const options: Partial<IHttpRequestOptions> = {};
	if (skipSslCertificateValidation !== undefined) {
		options.skipSslCertificateValidation = skipSslCertificateValidation;
	}
	if (proxy !== undefined) options.proxy = proxy;
	if (timeout !== undefined) options.timeout = timeout;
	return options;
}

/**
 * A VaultCall for the vault the node points at, made through the
 * authenticated request helper so the token is refreshed when it expires.
 */
async function vaultCall(
	context: IExecuteSingleFunctions,
	requestOptions: IHttpRequestOptions,
): Promise<VaultCall> {
	const credentials = credentialType(context);
	const { vaultServerUrl } = (await context.getCredentials(credentials)) as {
		vaultServerUrl: string;
	};
	const vaultId = String(context.getNodeParameter('vaultId'));
	const base = `${String(vaultServerUrl).replace(/\/$/, '')}${API_BASE}/vaults/${vaultId}`;
	const connection = connectionOptions(requestOptions);

	return async ({ path, ...options }) =>
		await context.helpers.httpRequestWithAuthentication.call(context, credentials, {
			...connection,
			...options,
			url: `${base}${path}`,
			headers: { Accept: 'application/json', ...options.headers },
			json: !Buffer.isBuffer(options.body),
		});
}

/**
 * Reads the input binary named in "Input Binary Field" and the file name to
 * upload it as: "File Name" when set, else the binary's own file name. Binary
 * data n8n keeps outside memory is streamed part by part.
 */
function binaryContent(context: IExecuteSingleFunctions): UploadContent {
	const property = String(context.getNodeParameter('binaryPropertyName', 'data'));
	const binary = context.helpers.assertBinaryData(property);
	const named = String(context.getNodeParameter('fileName', '') ?? '').trim();
	const fileName = named || binary.fileName;
	if (!fileName) {
		throw new NodeOperationError(
			context.getNode(),
			`The binary in "${property}" has no file name. Set "File Name".`,
		);
	}
	const binaryId = binary.id;
	const parts = binaryId
		? streamParts(async () => await context.helpers.getBinaryStream(binaryId))
		: async function* (partSize: number) {
				yield* bufferParts(await context.helpers.getBinaryDataBuffer(property))(partSize);
			};
	return { fileName, parts };
}

/** The HTTP status an n8n request error carries, when it has one. */
function statusOf(error: unknown): number | undefined {
	const candidate = error as { httpCode?: unknown; cause?: { status?: unknown } };
	const status = Number(candidate.httpCode ?? candidate.cause?.status);
	return Number.isInteger(status) && status > 0 ? status : undefined;
}

/**
 * The node error for a failed upload: it names the step and keeps Vault's own
 * description, with a hint only where one applies.
 *
 * The message names the file, because the message is all that an item shows
 * when the node continues on error. n8n replaces a message that contains a
 * system error code anywhere in it, though, and file names do
 * ("BaseAccessory.ipt" contains EACCES): for such a file the name moves to the
 * description, so the step and status stay readable.
 */
function uploadFailure(
	context: IExecuteSingleFunctions,
	fileName: string,
	failure: UploadFailure,
): NodeOperationError {
	const status = statusOf(failure.cause);
	const original = (failure.cause as { description?: unknown; message?: unknown }) ?? {};
	const hints = [typeof original.description === 'string' ? original.description : undefined];
	if (status === 404 || status === 405) {
		hints.push('The file upload channel needs Vault 2027.2 or newer.');
	}
	if (failure.started) {
		hints.push(
			'An upload that fails part-way cannot be resumed: run the node again to start a new upload.',
		);
	}
	const reason = typeof original.message === 'string' ? `: ${original.message}` : '';
	const outcome = ` to Vault failed while ${failure.step}${status ? ` (HTTP ${status})` : ''}${reason}`;
	const build = (message: string, notes: Array<string | undefined>) =>
		new NodeOperationError(context.getNode(), failure.cause as Error, {
			message,
			description: notes.filter(Boolean).join(' ') || undefined,
		});

	const withName = `Uploading "${fileName}"${outcome}`;
	const named = build(withName, hints);
	// n8n left the message alone, so it will again when it wraps this error.
	if (named.message === withName) return named;
	return build(`Uploading the file${outcome}`, [`File: "${fileName}".`, ...hints]);
}

/** Uploads the input binary and returns the ticket, as a node error on failure. */
async function uploadBinary(
	context: IExecuteSingleFunctions,
	requestOptions: IHttpRequestOptions,
): Promise<{ fileName: string; uploadTicket: string }> {
	const content = binaryContent(context);
	const fail: FailUpload = (failure) => {
		throw uploadFailure(context, content.fileName, failure);
	};
	const uploadTicket = await uploadContent(await vaultCall(context, requestOptions), content, fail);
	return { fileName: content.fileName, uploadTicket };
}

/** Upload for "Add File": uploads the binary, then sends its ticket and name. */
export const uploadForAddFile: RequestStep = {
	reads: ['vaultId', 'binaryPropertyName', 'fileName'],
	async run(requestOptions) {
		const { fileName, uploadTicket } = await uploadBinary(this, requestOptions);
		const body = (requestOptions.body ?? {}) as IDataObject;
		requestOptions.body = { ...body, name: fileName, uploadTicket };
		return requestOptions;
	},
};

/**
 * Upload for "Check In File": with "Upload New Content" on, uploads the binary
 * and sends its ticket; with it off, checks in without new content.
 */
export const uploadForCheckIn: RequestStep = {
	reads: ['vaultId', 'uploadNewContent', 'binaryPropertyName', 'fileName'],
	async run(requestOptions) {
		if (!this.getNodeParameter('uploadNewContent', true)) return requestOptions;
		const { uploadTicket } = await uploadBinary(this, requestOptions);
		const body = (requestOptions.body ?? {}) as IDataObject;
		requestOptions.body = { ...body, uploadTicket };
		return requestOptions;
	},
};
