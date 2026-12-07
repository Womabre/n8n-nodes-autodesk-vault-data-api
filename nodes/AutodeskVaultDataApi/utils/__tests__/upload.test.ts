import { describe, expect, it, vi } from 'vitest';
import {
	NodeOperationError,
	type IExecuteSingleFunctions,
	type IHttpRequestOptions,
} from 'n8n-workflow';
import { uploadContent, uploadForAddFile, uploadForCheckIn, type VaultCall } from '../upload';

type CallOptions = Parameters<VaultCall>[0];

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

describe('uploadContent', () => {
	it('opens a session, sends zero-based parts no larger than maxPartSize, and completes', async () => {
		const { call, calls } = fakeVault(4);
		const ticket = await uploadContent(call, {
			fileName: 'Bracket.ipt',
			data: Buffer.from('0123456789'),
		});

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
		await uploadContent(call, { fileName: 'a.ipt', data: Buffer.from('0123456789') });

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
		await uploadContent(call, { fileName: 'a.ipt', data: Buffer.from('small') });
		expect(calls.filter((entry) => entry.path.includes('/parts/'))).toHaveLength(1);
	});

	it('sends no part for empty content and still completes', async () => {
		const { call, calls } = fakeVault(4);
		await uploadContent(call, { fileName: 'empty.txt', data: Buffer.alloc(0) });
		expect(calls.map((entry) => entry.path)).toEqual([
			'/file-uploads',
			'/file-uploads/u1:complete',
		]);
	});

	it('fails when the completed upload has no ticket', async () => {
		const { call } = fakeVault(4, { uploadTicket: '' });
		await expect(
			uploadContent(call, { fileName: 'a.ipt', data: Buffer.from('x') }),
		).rejects.toThrow('no uploadTicket');
	});

	it('fails when the session response has no token', async () => {
		const call: VaultCall = async () => ({ uploadId: 'u1' });
		await expect(
			uploadContent(call, { fileName: 'a.ipt', data: Buffer.from('x') }),
		).rejects.toThrow('no uploadId or uploadSessionToken');
	});
});

/** An n8n context whose authenticated request helper is the fake Vault. */
function makeCtx(params: Record<string, unknown>, binary = { fileName: 'Bracket.ipt' }) {
	const { call, calls } = fakeVault(1000);
	const httpRequestWithAuthentication = vi.fn(
		async (_credentialType: string, options: IHttpRequestOptions) => {
			const path = String(options.url).replace(
				'https://vault.example/AutodeskDM/Services/api/vault/v2/vaults/9',
				'',
			);
			return await call({
				method: options.method,
				path,
				body: options.body,
				headers: options.headers,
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
			assertBinaryData: vi.fn(() => binary),
			getBinaryDataBuffer: vi.fn(async () => Buffer.from('content')),
		},
	} as unknown as IExecuteSingleFunctions;
	return { ctx, calls, httpRequestWithAuthentication };
}

const request = (body?: object) =>
	({ url: '/x', method: 'POST', ...(body ? { body } : {}) }) as IHttpRequestOptions;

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
		expect(httpRequestWithAuthentication.mock.calls[0][0]).toBe('autodeskVaultAccountApi');
		// Parts go out as raw bytes, everything else as JSON.
		expect(httpRequestWithAuthentication.mock.calls.map(([, options]) => options.json)).toEqual([
			true,
			false,
			true,
		]);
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
		const { ctx } = makeCtx({ vaultId: '9' }, { fileName: '' } as { fileName: string });
		await expect(uploadForAddFile.run.call(ctx, request())).rejects.toThrow(NodeOperationError);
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
