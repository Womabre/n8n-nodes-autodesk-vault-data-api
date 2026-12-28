import { describe, expect, it, vi } from 'vitest';
import type { IExecuteSingleFunctions, IHttpRequestOptions } from 'n8n-workflow';
import { bodyPreSend, type BodyBuilder } from '../../definition/body';
import {
	addFileBody,
	attributeValueBody,
	checkInBody,
	createFolderBody,
	createItemBody,
	fileCategoriesBody,
	filePropertiesBody,
	idList,
	latestFilesBody,
} from '../vault2027Bodies';

const BASE = '/AutodeskDM/Services/api/vault/v2/vaults/9';

function makeCtx(params: Record<string, unknown>): IExecuteSingleFunctions {
	return {
		getNodeParameter: vi.fn((name: string, ...fallback: unknown[]) => {
			if (name in params) return params[name];
			if (fallback.length === 0) throw new Error(`Could not get parameter "${name}"`);
			return fallback[0];
		}),
		getNode: vi.fn(() => ({ name: 'Vault', type: 'autodeskVaultDataApi', typeVersion: 1.1 })),
	} as unknown as IExecuteSingleFunctions;
}

/** Runs a builder through the preSend the node uses and returns the body. */
async function body(builder: BodyBuilder, params: Record<string, unknown>): Promise<unknown> {
	const options = { url: '/x', method: 'POST' } as IHttpRequestOptions;
	return (await bodyPreSend(builder).call(makeCtx(params), options)).body;
}

/** A resource locator value as n8n hands it to a preSend. */
const locator = (value: string) => ({ __rl: true, mode: 'list', value });

describe('idList', () => {
	it('splits on commas, spaces and new lines', () => {
		expect(idList(' 213, 219\n220 ')).toEqual(['213', '219', '220']);
	});
});

describe('latestFilesBody', () => {
	it('sends a bare array of numeric IDs', async () => {
		expect(await body(latestFilesBody, { fileMasterIds: '213, 219' })).toEqual([213, 219]);
	});

	it('refuses an ID that is not a number', async () => {
		await expect(body(latestFilesBody, { fileMasterIds: '213, abc' })).rejects.toThrow(
			'"abc" is not a numeric file ID',
		);
	});

	it('refuses an empty list', async () => {
		await expect(body(latestFilesBody, { fileMasterIds: ' , ' })).rejects.toThrow(
			'at least one file ID',
		);
	});
});

describe('filePropertiesBody', () => {
	it('sends the property rows and skips rows left wholly empty', async () => {
		const result = await body(filePropertiesBody, {
			propertyValues: {
				property: [
					{ propertyDefinitionId: '96', value: 'Approved for build' },
					{ propertyDefinitionId: ' ', value: '' },
				],
			},
		});
		expect(result).toEqual({
			properties: [{ propertyDefinitionId: '96', value: 'Approved for build' }],
		});
	});

	it('refuses a row with a value but no numeric definition ID, naming the row', async () => {
		await expect(
			body(filePropertiesBody, {
				propertyValues: {
					property: [
						{ propertyDefinitionId: '96', value: 'a' },
						{ propertyDefinitionId: '', value: 'lost' },
					],
				},
			}),
		).rejects.toThrow('Property 2 needs a numeric property definition ID');
		await expect(
			body(filePropertiesBody, {
				propertyValues: { property: [{ propertyDefinitionId: 'Title', value: 'a' }] },
			}),
		).rejects.toThrow('Property 1 needs a numeric');
	});

	it('refuses an update with no property', async () => {
		await expect(body(filePropertiesBody, { propertyValues: {} })).rejects.toThrow(
			'at least one property',
		);
	});
});

describe('fileCategoriesBody', () => {
	it('turns file and category IDs into the URLs the API reads', async () => {
		const result = await body(fileCategoriesBody, {
			vaultId: '9',
			fileCategoryUpdates: {
				update: [
					{ fileId: '219', categoryId: '2', comment: 'Recategorised' },
					{ fileId: '220', categoryId: '3', comment: '' },
					{ fileId: '', categoryId: '' },
				],
			},
		});
		expect(result).toEqual({
			updateFileCategoryRequests: [
				{
					entityUrl: `${BASE}/files/219`,
					categoryUrl: `${BASE}/categories/2`,
					comment: 'Recategorised',
				},
				{ entityUrl: `${BASE}/files/220`, categoryUrl: `${BASE}/categories/3` },
			],
		});
	});

	it('refuses a half-filled or non-numeric row, naming it', async () => {
		await expect(
			body(fileCategoriesBody, {
				vaultId: '9',
				fileCategoryUpdates: {
					update: [
						{ fileId: '219', categoryId: '2' },
						{ fileId: '220', categoryId: '' },
					],
				},
			}),
		).rejects.toThrow('Update 2 needs a numeric file ID and a numeric category ID');
		await expect(
			body(fileCategoriesBody, {
				vaultId: '9',
				fileCategoryUpdates: { update: [{ fileId: 'Bracket.ipt', categoryId: '2' }] },
			}),
		).rejects.toThrow('Update 1 needs a numeric');
	});

	it('refuses an update with no row', async () => {
		await expect(
			body(fileCategoriesBody, { vaultId: '9', fileCategoryUpdates: {} }),
		).rejects.toThrow('both a file ID and a category ID');
	});
});

describe('addFileBody', () => {
	it('sends the folder ID a resource locator holds and the comment', async () => {
		expect(
			await body(addFileBody, { folderId: locator('1'), checkInComment: 'Initial check-in' }),
		).toEqual({ folderId: '1', comment: 'Initial check-in' });
	});

	it('leaves out an empty comment', async () => {
		expect(await body(addFileBody, { folderId: locator('1'), checkInComment: '' })).toEqual({
			folderId: '1',
		});
	});
});

describe('checkInBody', () => {
	it('sends the comment and Keep Checked Out when set', async () => {
		expect(await body(checkInBody, { checkInComment: 'Updated', keepCheckedOut: true })).toEqual({
			comment: 'Updated',
			keepCheckedOut: true,
		});
	});

	it('always sends Keep Checked Out, so a check-in without a comment still has a body', async () => {
		expect(await body(checkInBody, {})).toEqual({ keepCheckedOut: false });
		expect(await body(checkInBody, { checkInComment: '', keepCheckedOut: false })).toEqual({
			keepCheckedOut: false,
		});
	});
});

describe('createFolderBody', () => {
	it('sends parent, name, library flag and category', async () => {
		expect(
			await body(createFolderBody, {
				parentFolderId: locator('root'),
				folderName: ' 2027-Projects ',
				isLibrary: true,
				folderCategoryId: '4',
			}),
		).toEqual({ parentFolderId: 'root', name: '2027-Projects', isLibrary: true, categoryId: '4' });
	});

	it('leaves out the defaults', async () => {
		expect(await body(createFolderBody, { parentFolderId: locator('1'), folderName: 'A' })).toEqual(
			{ parentFolderId: '1', name: 'A' },
		);
	});

	it('refuses a multi-level name', async () => {
		await expect(
			body(createFolderBody, { parentFolderId: locator('1'), folderName: 'A/B' }),
		).rejects.toThrow('one folder level at a time');
	});
});

describe('createItemBody', () => {
	it('builds a scheme-numbered item with every optional field', async () => {
		const result = await body(createItemBody, {
			vaultId: '9',
			itemCategoryId: '8',
			itemNumbering: 'scheme',
			numberingSchemeId: '3',
			numberingSchemeFieldInputs: { input: [{ value: 'BRK-' }] },
			unitOfMeasureId: '1',
			itemTitle: 'Bracket',
			itemDescription: 'Synced from Fusion Manage',
			itemComment: 'created via REST',
			propertyValues: { property: [{ propertyDefinitionId: '109', value: 'Steel' }] },
		});
		expect(result).toEqual({
			categoryUrl: `${BASE}/categories/8`,
			numberingSchemeUrl: `${BASE}/numbering-schemes/3`,
			numberingSchemeFieldInputs: ['BRK-'],
			unitUrl: `${BASE}/units-of-measure/1`,
			title: 'Bracket',
			description: 'Synced from Fusion Manage',
			comment: 'created via REST',
			properties: [{ propertyDefinitionUrl: `${BASE}/property-definitions/109`, value: 'Steel' }],
		});
	});

	it('builds an item with an explicit number and never sends a scheme', async () => {
		const result = await body(createItemBody, {
			vaultId: '9',
			itemCategoryId: '8',
			itemNumbering: 'number',
			itemNumber: '100045',
			numberingSchemeId: '3',
		});
		expect(result).toEqual({ categoryUrl: `${BASE}/categories/8`, itemNumber: '100045' });
	});

	it('refuses a scheme-numbered item without a scheme', async () => {
		await expect(
			body(createItemBody, { vaultId: '9', itemCategoryId: '8', itemNumbering: 'scheme' }),
		).rejects.toThrow('Choose a numbering scheme');
	});

	it('refuses an item number longer than 128 characters', async () => {
		await expect(
			body(createItemBody, {
				vaultId: '9',
				itemCategoryId: '8',
				itemNumbering: 'number',
				itemNumber: 'x'.repeat(129),
			}),
		).rejects.toThrow('at most 128 characters');
	});
});

describe('attributeValueBody', () => {
	it('sends the value alone as a JSON string', async () => {
		const options = { url: '/x', method: 'PUT' } as IHttpRequestOptions;
		const result = await attributeValueBody.run.call(
			makeCtx({ attributeValue: '2027-Bracket' }),
			options,
		);
		expect(result.body).toBe('"2027-Bracket"');
	});

	it('sends an empty JSON string to clear the attribute', async () => {
		const options = { url: '/x', method: 'PUT' } as IHttpRequestOptions;
		const result = await attributeValueBody.run.call(makeCtx({ attributeValue: '' }), options);
		expect(result.body).toBe('""');
	});
});
