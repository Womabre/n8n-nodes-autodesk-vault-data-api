import { describe, expect, it, vi } from 'vitest';
import {
	NodeApiError,
	NodeOperationError,
	type IExecuteSingleFunctions,
	type IHttpRequestOptions,
	type JsonObject,
} from 'n8n-workflow';
import {
	bufferParts,
	streamParts,
	uploadContent,
	uploadForAddFile,
	uploadForCheckIn,
	type UploadFailure,
	type VaultCall,
} from '../upload';

type CallOptions = Parameters<VaultCall>[0];

/** A stream as n8n's getBinaryStream hands it out: an async iterable of chunks. */
async function* streamOf(chunks: Buffer[]): AsyncIterable<Buffer> {
	yield* chunks;
}

/** A fake Vault that records every call and answers like the upload channel. */
function fakeVault(maxPartSize: number, completeBody: object = { uploadTicket: 'ticket-1' }) {
	const calls: CallOptions[] = [];
	let token = 0;
	let received = 0;
	const call: VaultCall = async (options) => {
		calls.push(options);
		if (options.path === '/file-uploads') {
			return {
				uploadId: 'u1',
				uploadSessionToken: `t${token}`,
				state: 'open',
				maxPartSize,
				totalBytes: 0,
			};
		}
		if (options.path.includes('/parts/')) {
			received += (options.body as Buffer).length;
			token += 1;
			// The part response comes back as text, as with a non-JSON request.
			return JSON.stringify({
				uploadId: 'u1',
				uploadSessionToken: `t${token}`,
				state: 'uploading',
				maxPartSize,
				totalBytes: received,
			});
		}
		return { uploadId: 'u1', state: 'completed', size: received, ...completeBody };
	};
	return { call, calls };
}

/** A fail callback that throws the failure so a test can inspect it. */
const rethrow = (failure: UploadFailure): never => {
	throw failure;
};

const content = (data: string | Buffer, fileName = 'a.ipt') => ({
	fileName,
	parts: bufferParts(Buffer.from(data)),
});

async function collect(parts: AsyncIterable<Buffer>): Promise<string[]> {
	const out: string[] = [];
	for await (const part of parts) out.push(part.toString());
	return out;
}

describe('bufferParts and streamParts', () => {
	it('split a buffer into parts of the given size', async () => {
		expect(await collect(bufferParts(Buffer.from('0123456789'))(4))).toEqual([
			'0123',
			'4567',
			'89',
		]);
	});

	it('regroup stream chunks of any size into parts of the given size', async () => {
		const chunks = ['01', '2345678', '9', '', 'ab'].map((chunk) => Buffer.from(chunk));
		const parts = streamParts(async () => streamOf(chunks));
		expect(await collect(parts(4))).toEqual(['0123', '4567', '89ab']);
	});

	it('yield nothing for empty content', async () => {
		expect(await collect(bufferParts(Buffer.alloc(0))(4))).toEqual([]);
		expect(await collect(streamParts(async () => streamOf([]))(4))).toEqual([]);
	});
});

describe('uploadContent', () => {
	it('opens a session, sends zero-based parts no larger than maxPartSize, and completes', async () => {
		const { call, calls } = fakeVault(4);
		const ticket = await uploadContent(call, content('0123456789', 'Bracket.ipt'), rethrow);

		expect(ticket).toBe('ticket-1');
		expect(calls[0]).toEqual({
			method: 'POST',
			path: '/file-uploads',
			body: { fileName: 'Bracket.ipt' },
		});

		const parts = calls.slice(1, -1);
		expect(parts.map((part) => part.path)).toEqual([
			'/file-uploads/u1/parts/0',
			'/file-uploads/u1/parts/1',
			'/file-uploads/u1/parts/2',
		]);
		expect(parts.map((part) => (part.body as Buffer).toString())).toEqual(['0123', '4567', '89']);
		expect(parts.map((part) => part.method)).toEqual(['PUT', 'PUT', 'PUT']);
		expect(parts[2].headers).toEqual({
			'Content-Type': 'application/octet-stream',
			'Content-Length': '2',
			'X-Vault-Upload-Session': 't2',
		});
	});

	it('sends each part and the completion with the token the previous response gave', async () => {
		const { call, calls } = fakeVault(4);
		await uploadContent(call, content('0123456789'), rethrow);

		const tokens = calls
			.slice(1)
			.map((entry) => (entry.headers as Record<string, string>)['X-Vault-Upload-Session']);
		expect(tokens).toEqual(['t0', 't1', 't2', 't3']);
		expect(calls[calls.length - 1]).toEqual({
			method: 'POST',
			path: '/file-uploads/u1:complete',
			headers: { 'X-Vault-Upload-Session': 't3' },
		});
	});

	it('sends the whole file as one part when it fits', async () => {
		const { call, calls } = fakeVault(52418560);
		await uploadContent(call, content('small'), rethrow);
		expect(calls.filter((entry) => entry.path.includes('/parts/'))).toHaveLength(1);
	});

	it('sends no part for empty content and still completes', async () => {
		const { call, calls } = fakeVault(4);
		await uploadContent(call, content(''), rethrow);
		expect(calls.map((entry) => entry.path)).toEqual([
			'/file-uploads',
			'/file-uploads/u1:complete',
		]);
	});

	it('reports a failed part as started, naming the part', async () => {
		const { call: vault } = fakeVault(4);
		const cause = new Error('connection reset');
		const call: VaultCall = async (options) => {
			if (options.path.endsWith('/parts/1')) throw cause;
			return await vault(options);
		};
		await expect(uploadContent(call, content('0123456789'), rethrow)).rejects.toEqual({
			step: 'uploading part 2',
			cause,
			started: true,
		});
	});

	it('reports a refused session as not started', async () => {
		const cause = new Error('forbidden');
		const call: VaultCall = async () => {
			throw cause;
		};
		await expect(uploadContent(call, content('x'), rethrow)).rejects.toEqual({
			step: 'opening the upload session',
			cause,
			started: false,
		});
	});

	it('reports a completed upload without a ticket', async () => {
		const { call } = fakeVault(4, { uploadTicket: '' });
		await expect(uploadContent(call, content('x'), rethrow)).rejects.toMatchObject({
			step: 'completing the upload',
			started: true,
		});
	});

	it('reports a session response without a token', async () => {
		const call: VaultCall = async () => ({ uploadId: 'u1' });
		await expect(uploadContent(call, content('x'), rethrow)).rejects.toMatchObject({
			step: 'opening the upload session',
		});
	});
});

interface CtxOptions {
	binary?: { fileName?: string; id?: string };
	fail?: (path: string) => unknown;
}

/** An n8n context whose authenticated request helper is the fake Vault. */
function makeCtx(params: Record<string, unknown>, options: CtxOptions = {}) {
	const { call, calls } = fakeVault(1000);
	const httpRequestWithAuthentication = vi.fn(
		async (_credentialType: string, request: IHttpRequestOptions) => {
			const path = String(request.url).replace(
				'https://vault.example/AutodeskDM/Services/api/vault/v2/vaults/9',
				'',
			);
			const failure = options.fail?.(path);
			if (failure) throw failure;
			return await call({
				method: request.method,
				path,
				body: request.body,
				headers: request.headers,
			});
		},
	);
	const ctx = {
		getNodeParameter: vi.fn((name: string, fallback?: unknown) =>
			name in params ? params[name] : fallback,
		),
		getNode: vi.fn(() => ({ name: 'Vault', type: 'autodeskVaultDataApi', typeVersion: 1.1 })),
		getCredentials: vi.fn(async () => ({ vaultServerUrl: 'https://vault.example/' })),
		helpers: {
			httpRequestWithAuthentication,
			assertBinaryData: vi.fn(() => options.binary ?? { fileName: 'Bracket.ipt' }),
			getBinaryDataBuffer: vi.fn(async () => Buffer.from('content')),
			getBinaryStream: vi.fn(async () => streamOf([Buffer.from('streamed')])),
		},
	} as unknown as IExecuteSingleFunctions;
	return { ctx, calls, httpRequestWithAuthentication };
}

const request = (body?: object, extra: Partial<IHttpRequestOptions> = {}) =>
	({ url: '/x', method: 'POST', ...(body ? { body } : {}), ...extra }) as IHttpRequestOptions;

describe('uploadForAddFile', () => {
	it('uploads the binary and adds its name and ticket to the body', async () => {
		const { ctx, calls, httpRequestWithAuthentication } = makeCtx({
			authentication: 'VaultLogin',
			vaultId: '9',
			binaryPropertyName: 'data',
			fileName: '',
		});

		const result = await uploadForAddFile.run.call(ctx, request({ folderId: '1' }));

		expect(result.body).toEqual({ folderId: '1', name: 'Bracket.ipt', uploadTicket: 'ticket-1' });
		expect(calls[0].body).toEqual({ fileName: 'Bracket.ipt' });
		expect((calls[1].body as Buffer).toString()).toBe('content');
		expect(httpRequestWithAuthentication.mock.calls[0][0]).toBe('autodeskVaultAccountApi');
		// Parts go out as raw bytes, everything else as JSON.
		expect(httpRequestWithAuthentication.mock.calls.map(([, options]) => options.json)).toEqual([
			true,
			false,
			true,
		]);
	});

	it('streams binary data that n8n keeps outside memory', async () => {
		const { ctx, calls } = makeCtx(
			{ vaultId: '9' },
			{ binary: { fileName: 'Big.iam', id: 'filesystem-v2:abc' } },
		);
		await uploadForAddFile.run.call(ctx, request());
		expect((calls[1].body as Buffer).toString()).toBe('streamed');
		expect(ctx.helpers.getBinaryDataBuffer).not.toHaveBeenCalled();
	});

	it("sends every upload call with the node's SSL, proxy and timeout settings", async () => {
		const { ctx, httpRequestWithAuthentication } = makeCtx({ vaultId: '9' });
		const proxy = { host: 'proxy.example', port: 8080 };
		await uploadForAddFile.run.call(
			ctx,
			request(undefined, { skipSslCertificateValidation: true, proxy, timeout: 120000 }),
		);
		for (const [, options] of httpRequestWithAuthentication.mock.calls) {
			expect(options).toMatchObject({ skipSslCertificateValidation: true, proxy, timeout: 120000 });
		}
	});

	it('uploads under "File Name" when it is set', async () => {
		const { ctx, calls } = makeCtx({ vaultId: '9', fileName: ' Renamed.ipt ' });
		const result = await uploadForAddFile.run.call(ctx, request());
		expect(calls[0].body).toEqual({ fileName: 'Renamed.ipt' });
		expect(result.body).toMatchObject({ name: 'Renamed.ipt' });
	});

	it('uses the OAuth2 credential when that is the authentication method', async () => {
		const { ctx, httpRequestWithAuthentication } = makeCtx({
			authentication: 'OAuth2',
			vaultId: '9',
		});
		await uploadForAddFile.run.call(ctx, request());
		expect(httpRequestWithAuthentication.mock.calls[0][0]).toBe('autodeskVaultDataOAuth2Api');
	});

	it('fails as a node error when the binary has no name and none is given', async () => {
		const { ctx } = makeCtx({ vaultId: '9' }, { binary: { fileName: '' } });
		await expect(uploadForAddFile.run.call(ctx, request())).rejects.toThrow(NodeOperationError);
	});

	it("keeps Vault's own error, names the step and status, and gives no version hint on a 403", async () => {
		const refused = Object.assign(new Error('Forbidden'), {
			httpCode: '403',
			description: 'No permission on the folder',
		});
		const { ctx } = makeCtx(
			{ vaultId: '9' },
			{ fail: (path) => (path === '/file-uploads' ? refused : undefined) },
		);
		const error = (await uploadForAddFile.run
			.call(ctx, request())
			.catch((e) => e)) as NodeOperationError;
		expect(error).toBeInstanceOf(NodeOperationError);
		// The message is all an item shows when the node continues on error, so
		// it has to say which file failed.
		expect(error.message).toBe(
			'Uploading "Bracket.ipt" to Vault failed while opening the upload session (HTTP 403): Forbidden',
		);
		expect(error.description).toBe('No permission on the folder');
	});

	// n8n replaces a message that contains a system error code anywhere in it.
	it.each(['BaseAccessory.ipt', 'Eperm-Housing.iam', 'Genoent.idw'])(
		'keeps the step and status for %s, a file name that contains a system error code',
		async (fileName) => {
			const refused = Object.assign(new Error('Forbidden'), {
				httpCode: '403',
				description: 'No permission on the folder',
			});
			const { ctx } = makeCtx(
				{ vaultId: '9' },
				{ binary: { fileName }, fail: (path) => (path === '/file-uploads' ? refused : undefined) },
			);
			const error = (await uploadForAddFile.run
				.call(ctx, request())
				.catch((e) => e)) as NodeOperationError;
			expect(error.message).toBe(
				'Uploading the file to Vault failed while opening the upload session (HTTP 403): Forbidden',
			);
			expect(error.description).toBe(`File: "${fileName}". No permission on the folder`);
		},
	);

	// When the node stops on error, n8n wraps the error in a NodeApiError built
	// from its message and description, which checks the message once more.
	it.each(['Bracket.ipt', 'BaseAccessory.ipt'])(
		'still names %s, the step and the status after n8n wraps the error',
		async (fileName) => {
			const refused = Object.assign(new Error('Forbidden'), { httpCode: '403' });
			const { ctx } = makeCtx(
				{ vaultId: '9' },
				{ binary: { fileName }, fail: (path) => (path === '/file-uploads' ? refused : undefined) },
			);
			const error = (await uploadForAddFile.run
				.call(ctx, request())
				.catch((e) => e)) as NodeOperationError;
			const wrapped = new NodeApiError(ctx.getNode(), error as unknown as JsonObject, {
				message: error.message,
				description: error.description ?? undefined,
				httpCode: 'none',
			});
			expect(wrapped.message).toBe(error.message);
			expect(wrapped.message).toContain('while opening the upload session (HTTP 403)');
			expect(`${wrapped.message} ${wrapped.description ?? ''}`).toContain(`"${fileName}"`);
		},
	);

	it('hints at the Vault version on a 404 and at running again after a failed part', async () => {
		const missing = Object.assign(new Error('Not Found'), { httpCode: '404' });
		const { ctx } = makeCtx(
			{ vaultId: '9' },
			{ fail: (path) => (path.includes('/parts/') ? missing : undefined) },
		);
		const error = (await uploadForAddFile.run
			.call(ctx, request())
			.catch((e) => e)) as NodeOperationError;
		expect(error.message).toContain('failed while uploading part 1 (HTTP 404)');
		expect(error.description).toContain('needs Vault 2027.2 or newer');
		expect(error.description).toContain('run the node again');
	});
});

describe('uploadForCheckIn', () => {
	it('adds the upload ticket when "Upload New Content" is on', async () => {
		const { ctx } = makeCtx({ vaultId: '9', uploadNewContent: true });
		const result = await uploadForCheckIn.run.call(ctx, request({ comment: 'c' }));
		expect(result.body).toEqual({ comment: 'c', uploadTicket: 'ticket-1' });
	});

	it('sends nothing to Vault when "Upload New Content" is off', async () => {
		const { ctx, calls } = makeCtx({ vaultId: '9', uploadNewContent: false });
		const result = await uploadForCheckIn.run.call(ctx, request({ comment: 'c' }));
		expect(result.body).toEqual({ comment: 'c' });
		expect(calls).toHaveLength(0);
	});
});
