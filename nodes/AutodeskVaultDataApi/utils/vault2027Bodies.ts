import type { IDataObject } from 'n8n-workflow';
import { defineBody, type BodyBuilder } from '../definition/body';
import type { RequestStep } from '../definition/defineOperation';
import { API_BASE } from './constants';

const NUMERIC_ID = /^[0-9]+$/;

function text(value: unknown): string {
	return String(value ?? '').trim();
}

/**
 * Rows of the Properties fixed collection. A row left wholly empty is skipped;
 * a row with a value but no numeric property definition ID fails, naming it,
 * so no property is dropped without a word.
 */
export function propertyRows(
	value: unknown,
	fail: (message: string) => never,
): Array<{ propertyDefinitionId: string; value: string }> {
	const rows = (value as { property?: IDataObject[] } | null)?.property ?? [];
	const properties: Array<{ propertyDefinitionId: string; value: string }> = [];
	rows.forEach((row, index) => {
		const propertyDefinitionId = text(row.propertyDefinitionId);
		const rowValue = String(row.value ?? '');
		if (propertyDefinitionId === '' && rowValue === '') return;
		if (!NUMERIC_ID.test(propertyDefinitionId)) {
			fail(`Property ${index + 1} needs a numeric property definition ID`);
		}
		properties.push({ propertyDefinitionId, value: rowValue });
	});
	return properties;
}

/** Splits a list typed as IDs separated by commas, spaces or new lines. */
export function idList(value: unknown): string[] {
	return String(value ?? '')
		.split(/[\s,]+/)
		.map((id) => id.trim())
		.filter((id) => id !== '');
}

function vaultUrl(vaultId: unknown, path: string): string {
	return `${API_BASE}/vaults/${String(vaultId)}${path}`;
}

/** Body for `POST /files/{id}:update-properties`. */
export const filePropertiesBody: BodyBuilder = defineBody({
	reads: { propertyValues: {} },
	build(values, fail) {
		const properties = propertyRows(values.propertyValues, fail);
		if (properties.length === 0) {
			return fail('Add at least one property that has a property definition ID');
		}
		return { properties };
	},
});

/** Body for `POST /files/latest`: a bare array of file master IDs as numbers. */
export const latestFilesBody: BodyBuilder = defineBody({
	reads: { fileMasterIds: undefined },
	build(values, fail) {
		const ids = idList(values.fileMasterIds);
		const invalid = ids.find((id) => !NUMERIC_ID.test(id));
		if (invalid !== undefined) return fail(`"${invalid}" is not a numeric file ID`);
		if (ids.length === 0) return fail('Enter at least one file ID');
		return ids.map(Number);
	},
});

/** Body for `POST /files:update-categories`: entity and category IDs become URLs. */
export const fileCategoriesBody: BodyBuilder = defineBody({
	reads: { vaultId: undefined, fileCategoryUpdates: {} },
	build(values, fail) {
		const rows = (values.fileCategoryUpdates as { update?: IDataObject[] } | null)?.update ?? [];
		const updateFileCategoryRequests: IDataObject[] = [];
		rows.forEach((row, index) => {
			const fileId = text(row.fileId);
			const categoryId = text(row.categoryId);
			if (fileId === '' && categoryId === '' && !row.comment) return;
			if (!NUMERIC_ID.test(fileId) || !NUMERIC_ID.test(categoryId)) {
				fail(`Update ${index + 1} needs a numeric file ID and a numeric category ID`);
			}
			const request: IDataObject = {
				entityUrl: vaultUrl(values.vaultId, `/files/${fileId}`),
				categoryUrl: vaultUrl(values.vaultId, `/categories/${categoryId}`),
			};
			if (row.comment) request.comment = String(row.comment);
			updateFileCategoryRequests.push(request);
		});
		if (updateFileCategoryRequests.length === 0) {
			return fail('Add at least one update that has both a file ID and a category ID');
		}
		return { updateFileCategoryRequests };
	},
});

/** Body for `POST /folders`. */
export const createFolderBody: BodyBuilder = defineBody({
	reads: {
		parentFolderId: undefined,
		folderName: undefined,
		isLibrary: false,
		folderCategoryId: '',
	},
	build(values, fail) {
		const name = String(values.folderName ?? '').trim();
		if (name === '') return fail('Enter a folder name');
		if (/[\\/]/.test(name)) {
			return fail('A folder name cannot contain "/" or "\\"; create one folder level at a time');
		}
		const body: IDataObject = { parentFolderId: String(values.parentFolderId), name };
		if (values.isLibrary) body.isLibrary = true;
		if (values.folderCategoryId) body.categoryId = String(values.folderCategoryId);
		return body;
	},
});

/** Body for `POST /items`: IDs chosen in the UI become the URLs the API reads. */
export const createItemBody: BodyBuilder = defineBody({
	reads: {
		vaultId: undefined,
		itemCategoryId: undefined,
		itemNumbering: 'scheme',
		numberingSchemeId: '',
		numberingSchemeFieldInputs: {},
		itemNumber: '',
		unitOfMeasureId: '',
		itemTitle: '',
		itemDescription: '',
		itemComment: '',
		propertyValues: {},
	},
	build(values, fail) {
		const body: IDataObject = {
			categoryUrl: vaultUrl(values.vaultId, `/categories/${String(values.itemCategoryId)}`),
		};

		if (values.itemNumbering === 'number') {
			const itemNumber = String(values.itemNumber ?? '').trim();
			if (itemNumber === '') return fail('Enter an item number');
			if (itemNumber.length > 128) return fail('An item number is at most 128 characters');
			body.itemNumber = itemNumber;
		} else {
			if (!values.numberingSchemeId) return fail('Choose a numbering scheme');
			body.numberingSchemeUrl = vaultUrl(
				values.vaultId,
				`/numbering-schemes/${String(values.numberingSchemeId)}`,
			);
			const inputs =
				(values.numberingSchemeFieldInputs as { input?: IDataObject[] } | null)?.input ?? [];
			if (inputs.length > 0) {
				body.numberingSchemeFieldInputs = inputs.map((input) => String(input.value ?? ''));
			}
		}

		if (values.unitOfMeasureId) {
			body.unitUrl = vaultUrl(
				values.vaultId,
				`/units-of-measure/${String(values.unitOfMeasureId)}`,
			);
		}
		if (values.itemTitle) body.title = String(values.itemTitle);
		if (values.itemDescription) body.description = String(values.itemDescription);
		if (values.itemComment) body.comment = String(values.itemComment);

		const properties = propertyRows(values.propertyValues, fail).map((row) => ({
			propertyDefinitionUrl: vaultUrl(
				values.vaultId,
				`/property-definitions/${row.propertyDefinitionId}`,
			),
			value: row.value,
		}));
		if (properties.length > 0) body.properties = properties;
		return body;
	},
});

/**
 * Body for the attribute PUT endpoints: the value alone, as a JSON string
 * (`"2027-Bracket"`). A body builder cannot return a bare string, so this step
 * sets the serialized value as the whole body.
 */
export const attributeValueBody: RequestStep = {
	reads: ['attributeValue'],
	async run(requestOptions) {
		requestOptions.body = JSON.stringify(String(this.getNodeParameter('attributeValue', '')));
		return requestOptions;
	},
};

/** Body for `POST /files`; the upload step adds the name and the upload ticket. */
export const addFileBody: BodyBuilder = defineBody({
	reads: { folderId: undefined, checkInComment: '' },
	build(values) {
		const body: IDataObject = { folderId: String(values.folderId) };
		if (values.checkInComment) body.comment = String(values.checkInComment);
		return body;
	},
});

/** Body for `POST /files/{id}:checkin`; the upload step adds the ticket. */
export const checkInBody: BodyBuilder = defineBody({
	reads: { checkInComment: '', keepCheckedOut: false },
	build(values) {
		// Keep Checked Out is always sent: n8n sends no body at all for an empty
		// object, and a check-in without a comment would go out without one.
		const body: IDataObject = { keepCheckedOut: Boolean(values.keepCheckedOut) };
		if (values.checkInComment) body.comment = String(values.checkInComment);
		return body;
	},
});
