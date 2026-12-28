/**
 * The request of every operation added after 2.0.1 (Vault Data API 2.2.0,
 * Vault 2027.2): method, path and query, written out as the API reference
 * gives them.
 *
 * `{name}` in a path is the node parameter of that name; a query maps the name
 * the API takes to the node parameter that fills it.
 */
export type AddedRequest = [
	key: string,
	method: string,
	path: string,
	query?: Record<string, string>,
];

const attribute = { namespc: 'attributeNamespace', attribute: 'attributeName' };
const entityClass = { 'filter[entityClassId]': 'entityClassFilter' };

export const ADDED_REQUESTS: AddedRequest[] = [
	['categories/getCategories', 'GET', '/vaults/{vaultId}/categories', entityClass],
	['categories/getCategoryById', 'GET', '/vaults/{vaultId}/categories/{categoryId}'],
	['files/addFile', 'POST', '/vaults/{vaultId}/files'],
	['files/checkInFile', 'POST', '/vaults/{vaultId}/files/{fileMasterId}:checkin'],
	['files/checkOutFile', 'POST', '/vaults/{vaultId}/files/{fileMasterId}:checkout'],
	[
		'files/getFileAttributes',
		'GET',
		'/vaults/{vaultId}/files/{fileMasterId}/attributes',
		attribute,
	],
	[
		'files/getLatestFileVersions',
		'POST',
		'/vaults/{vaultId}/files/latest',
		{ 'option[checkedInOnly]': 'checkedInOnly', 'option[propDefIds]': 'propDefIds' },
	],
	['files/setFileAttribute', 'PUT', '/vaults/{vaultId}/files/{fileMasterId}/attributes', attribute],
	['files/undoCheckOutFile', 'POST', '/vaults/{vaultId}/files/{fileMasterId}:undo-checkout'],
	['files/updateFileCategories', 'POST', '/vaults/{vaultId}/files:update-categories'],
	[
		'files/updateFileProperties',
		'POST',
		'/vaults/{vaultId}/files/{fileMasterId}:update-properties',
	],
	['folders/createFolder', 'POST', '/vaults/{vaultId}/folders'],
	['items/createItem', 'POST', '/vaults/{vaultId}/items'],
	[
		'items/getItemAttributes',
		'GET',
		'/vaults/{vaultId}/items/{itemMasterId}/attributes',
		attribute,
	],
	['items/setItemAttribute', 'PUT', '/vaults/{vaultId}/items/{itemMasterId}/attributes', attribute],
	[
		'numberingSchemes/getNumberingSchemeById',
		'GET',
		'/vaults/{vaultId}/numbering-schemes/{numberingSchemeId}',
	],
	[
		'numberingSchemes/getNumberingSchemes',
		'GET',
		'/vaults/{vaultId}/numbering-schemes',
		entityClass,
	],
	[
		'unitsOfMeasure/getUnitOfMeasureById',
		'GET',
		'/vaults/{vaultId}/units-of-measure/{unitOfMeasureId}',
	],
	['unitsOfMeasure/getUnitsOfMeasure', 'GET', '/vaults/{vaultId}/units-of-measure'],
];
