import type { INodeProperties } from 'n8n-workflow';
import { API_BASE } from '../utils/constants';
import { paginateByCursor } from '../utils/pagination';
import { listLoadOptions } from './loadOptions';

/**
 * Fields that operations of more than one resource declare with the same
 * shape. The builder never mutates them, so each is one shared constant.
 */

export const vaultId: INodeProperties = {
	displayName: 'Vault Name',
	name: 'vaultId',
	type: 'options',
	typeOptions: { loadOptions: listLoadOptions(`${API_BASE}/vaults`) },
	required: true,
	description:
		'The ID of the knowledge vault to retrieve. Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>.',
	default: '',
};

export const extendedModels: INodeProperties = {
	displayName: 'Extended Models',
	name: 'extendedModels',
	type: 'boolean',
	default: false,
	description: 'Whether to include extended model data in the response',
};

export const propDefIds: INodeProperties = {
	displayName: 'Property Definition IDs',
	name: 'propDefIds',
	type: 'string',
	default: '',
	description:
		"The properties that need to be returned. property IDs separated by ',', e.g. '1,2,3' 'all' means return all properties.",
	hint: "The properties that need to be returned. property IDs separated by ',', e.g. '1,2,3' 'all' means return all properties.",
	placeholder: 'e.g. all',
};

export const releasedOnly: INodeProperties = {
	displayName: 'Released Only',
	name: 'releasedOnly',
	type: 'boolean',
	default: false,
	description: 'Whether to include only results in a consumable (released) state',
};

export const releasedFilesOnly: INodeProperties = {
	displayName: 'Released Files Only',
	name: 'releasedFilesOnly',
	type: 'boolean',
	default: false,
	description: 'Whether to include only file versions in a consumable (released) state',
};

export const releasedItemsOnly: INodeProperties = {
	displayName: 'Released Items Only',
	name: 'releasedItemsOnly',
	type: 'boolean',
	default: false,
	description: 'Whether to include only item versions in a consumable (released) state',
};

export const latestOnly: INodeProperties = {
	displayName: 'Latest Only',
	name: 'latestOnly',
	type: 'boolean',
	default: true,
	description: 'Whether to include only the latest version',
};

export const q: INodeProperties = {
	displayName: 'Query',
	name: 'q',
	type: 'string',
	placeholder: 'e.g. Assembly',
	description:
		"The value to use for the search. Based on 'SearchContent' option, this parameter will either search across all properties or across all properties and content. Ex: q=Assembly, all objects that contain 'Assembly' within their properties will be returned.",
	default: '',
};

export const sort: INodeProperties = {
	displayName: 'Sort',
	name: 'sort',
	type: 'string',
	default: '',
	description:
		'Specifies sorting criteria for search results. Format: {propertyDefSysName} {sort-order} Accepted values for sort-order: asc, desc. Ex: sort = Revision desc,Name asc',
	placeholder: 'e.g. Revision desc,Name asc',
};

export const lifecycleComment: INodeProperties = {
	displayName: 'Comment',
	name: 'lifecycleComment',
	type: 'string',
	default: '',
	placeholder: 'e.g. Released after approval',
	description: 'A comment recorded with the lifecycle change',
};

/** Added by the builder to every paginated collection. */
export const returnAll: INodeProperties = {
	displayName: 'Return All',
	name: 'returnAll',
	type: 'boolean',
	default: false,
	description: 'Whether to return all results or only up to a given limit',
	routing: { send: { paginate: '={{ $value }}' }, operations: { pagination: paginateByCursor } },
};

/** Added by the builder to every paginated collection, after Return All. */
export const limit: INodeProperties = {
	displayName: 'Limit',
	name: 'limit',
	type: 'number',
	typeOptions: { minValue: 1, numberPrecision: 0 },
	description: 'Max number of results to return',
	hint: 'The server caps a single page at its "Page size configuration" (up to 1000). Enable Return All to fetch every page.',
	routing: { send: { type: 'query', property: 'limit' } },
	default: 50,
	displayOptions: { show: { returnAll: [false] } },
};

/** Entity class filter for the Vault 2027.2 category and numbering scheme lists. */
export const entityClassFilter: INodeProperties = {
	displayName: 'Entity Class',
	name: 'entityClassFilter',
	type: 'options',
	default: '',
	description: 'Return only entries for this entity class. Leave on All to return every class.',
	options: [
		{ name: 'All', value: '' },
		{ name: 'Change Order', value: 'CO' },
		{ name: 'File', value: 'FILE' },
		{ name: 'Folder', value: 'FLDR' },
		{ name: 'Item', value: 'ITEM' },
	],
};

export const attributeNamespace: INodeProperties = {
	displayName: 'Namespace',
	name: 'attributeNamespace',
	type: 'string',
	required: true,
	default: '',
	placeholder: 'e.g. Custom',
	description: 'The attribute namespace to read or write',
};

/** The attribute name on Get, where it is optional (empty returns the whole namespace). */
export const attributeNameFilter: INodeProperties = {
	displayName: 'Attribute',
	name: 'attributeName',
	type: 'string',
	default: '',
	placeholder: 'e.g. Project',
	description:
		'Return only this attribute. Leave empty to return every attribute in the namespace. Each attribute becomes one item; none found returns no items.',
};

/** The attribute name on Set, where it is required. */
export const attributeName: INodeProperties = {
	displayName: 'Attribute',
	name: 'attributeName',
	type: 'string',
	required: true,
	default: '',
	placeholder: 'e.g. Project',
	description: 'The attribute to set',
};

export const attributeValue: INodeProperties = {
	displayName: 'Value',
	name: 'attributeValue',
	type: 'string',
	default: '',
	placeholder: 'e.g. 2027-Bracket',
	description: 'The value to store. An empty value clears the attribute.',
};

export const binaryPropertyName: INodeProperties = {
	displayName: 'Input Binary Field',
	name: 'binaryPropertyName',
	type: 'string',
	required: true,
	default: 'data',
	placeholder: 'e.g. data',
	hint: 'The name of the input binary field holding the file to upload',
	description: 'The name of the input binary field holding the file to upload',
};

export const uploadFileName: INodeProperties = {
	displayName: 'File Name',
	name: 'fileName',
	type: 'string',
	default: '',
	placeholder: 'e.g. Bracket.ipt',
	description:
		"The name to upload the file as, extension included. Leave empty to use the binary's own file name.",
};

/** "File Name" on Check In: names the upload; the Vault file is not renamed. */
export const checkInUploadFileName: INodeProperties = {
	displayName: 'Upload File Name',
	name: 'fileName',
	type: 'string',
	default: '',
	placeholder: 'e.g. Bracket.ipt',
	description:
		"The name the new content is uploaded under, extension included. It does not rename the file in Vault. Leave empty to use the binary's own file name.",
	displayOptions: { show: { uploadNewContent: [true] } },
};

export const checkInComment: INodeProperties = {
	displayName: 'Comment',
	name: 'checkInComment',
	type: 'string',
	default: '',
	placeholder: 'e.g. Updated bracket geometry',
	description: 'The comment recorded with the new version',
};

/**
 * The fixed collection for writing property values on a create or update.
 * Each row is a property definition ID and the value to write.
 */
export const propertyValues: INodeProperties = {
	displayName: 'Properties',
	name: 'propertyValues',
	type: 'fixedCollection',
	typeOptions: { multipleValues: true },
	default: {},
	placeholder: 'Add Property',
	description: 'User-defined properties to write, one row per property',
	options: [
		{
			displayName: 'Property',
			name: 'property',
			values: [
				{
					displayName: 'Property Definition ID',
					name: 'propertyDefinitionId',
					type: 'string',
					default: '',
					placeholder: 'e.g. 96',
					description:
						'The ID of the property definition. Property > Get Many Property Definitions lists them.',
				},
				{
					displayName: 'Value',
					name: 'value',
					type: 'string',
					default: '',
					placeholder: 'e.g. Approved for build',
					description: 'The value to write',
				},
			],
		},
	],
};
