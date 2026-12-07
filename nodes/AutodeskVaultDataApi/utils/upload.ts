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

/** What `:complete` returns; the ticket is what file create and check-in read. */
interface CompletedUpload {
	uploadTicket: string;
	size?: number;
}

/** The content to upload and the name the upload session is opened with. */
export interface UploadContent {
	fileName: string;
	data: Buffer;
}

/** One authenticated call to the Vault Data API, below `/vaults/{vaultId}`. */
export type VaultCall = (
	options: Pick<IHttpRequestOptions, 'method' | 'body' | 'headers'> & { path: string },
) => Promise<unknown>;

function parsed(body: unknown): IDataObject {
	if (typeof body === 'string') return JSON.parse(body) as IDataObject;
	if (Buffer.isBuffer(body)) return JSON.parse(body.toString('utf8')) as IDataObject;
	return (body ?? {}) as IDataObject;
}

function session(body: unknown): UploadSession {
	const json = parsed(body);
	const { uploadId, uploadSessionToken, maxPartSize } = json;
	if (typeof uploadId !== 'string' || typeof uploadSessionToken !== 'string') {
		throw new Error('the upload session response has no uploadId or uploadSessionToken');
	}
	return {
		uploadId,
		uploadSessionToken,
		maxPartSize: typeof maxPartSize === 'number' && maxPartSize > 0 ? maxPartSize : 0,
	};
}

/**
 * Uploads content through the Vault 2027.2 file upload channel and returns the
 * upload ticket: open a session, send the parts in order from index 0 (each no
 * larger than the session's maxPartSize, each with the session token the last
 * response gave), then complete it.
 *
 * The Filestore upload is append-only, so a failed part is never replayed;
 * the error says to run the operation again, which opens a new session.
 */
export async function uploadContent(call: VaultCall, content: UploadContent): Promise<string> {
	let current = session(
		await call({ method: 'POST', path: '/file-uploads', body: { fileName: content.fileName } }),
	);
	const partSize = current.maxPartSize || content.data.length || 1;

	for (let offset = 0, partIndex = 0; offset < content.data.length; partIndex++) {
		const part = content.data.subarray(offset, offset + partSize);
		const next = session(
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
		current = { ...next, uploadId: next.uploadId || current.uploadId };
		offset += part.length;
	}

	const completed = parsed(
		await call({
			method: 'POST',
			path: `/file-uploads/${current.uploadId}:complete`,
			headers: { 'X-Vault-Upload-Session': current.uploadSessionToken },
		}),
	) as unknown as CompletedUpload;
	if (typeof completed.uploadTicket !== 'string' || completed.uploadTicket === '') {
		throw new Error('the completed upload has no uploadTicket');
	}
	return completed.uploadTicket;
}

/** The credential type the node's Authentication Method field selects. */
export function credentialType(context: IExecuteSingleFunctions): string {
	return context.getNodeParameter('authentication') === 'OAuth2'
		? 'autodeskVaultDataOAuth2Api'
		: 'autodeskVaultAccountApi';
}

/**
 * A VaultCall for the vault the node points at, made through the
 * authenticated request helper so the token is refreshed when it expires.
 */
async function vaultCall(context: IExecuteSingleFunctions): Promise<VaultCall> {
	const credentials = credentialType(context);
	const { vaultServerUrl } = (await context.getCredentials(credentials)) as {
		vaultServerUrl: string;
	};
	const vaultId = String(context.getNodeParameter('vaultId'));
	const base = `${String(vaultServerUrl).replace(/\/$/, '')}${API_BASE}/vaults/${vaultId}`;

	return async ({ path, ...options }) =>
		await context.helpers.httpRequestWithAuthentication.call(context, credentials, {
			...options,
			url: `${base}${path}`,
			headers: { Accept: 'application/json', ...options.headers },
			json: !Buffer.isBuffer(options.body),
		});
}

/**
 * Reads the input binary named in "Input Binary Field" and the file name to
 * upload it as: "File Name" when set, else the binary's own file name.
 */
async function binaryContent(context: IExecuteSingleFunctions): Promise<UploadContent> {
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
	return { fileName, data: await context.helpers.getBinaryDataBuffer(property) };
}

/**
 * Uploads the input binary and returns the ticket, as a node error that names
 * the failing step when Vault refuses it.
 */
async function uploadBinary(context: IExecuteSingleFunctions): Promise<{
	fileName: string;
	uploadTicket: string;
}> {
	const content = await binaryContent(context);
	try {
		const uploadTicket = await uploadContent(await vaultCall(context), content);
		return { fileName: content.fileName, uploadTicket };
	} catch (error) {
		throw new NodeOperationError(context.getNode(), error as Error, {
			message: `Uploading "${content.fileName}" to Vault failed`,
			description:
				'The file upload channel needs Vault 2027.2 or newer. An upload that fails part-way is not resumed: run the node again to start a new upload.',
		});
	}
}

/** Upload for "Add File": uploads the binary, then sends its ticket and name. */
export const uploadForAddFile: RequestStep = {
	reads: ['vaultId', 'binaryPropertyName', 'fileName'],
	async run(requestOptions) {
		const { fileName, uploadTicket } = await uploadBinary(this);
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
		const { uploadTicket } = await uploadBinary(this);
		const body = (requestOptions.body ?? {}) as IDataObject;
		requestOptions.body = { ...body, uploadTicket };
		return requestOptions;
	},
};
