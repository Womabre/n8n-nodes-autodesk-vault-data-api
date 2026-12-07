import { API_BASE } from '../utils/constants';
import { defineOperation, defineResource } from '../definition/defineOperation';
import { entityClassFilter, vaultId } from '../definition/fields';
import { listLoadOptions } from '../definition/loadOptions';

export const resource = defineResource({
	value: 'numberingSchemes',
	defaultOperation: 'getNumberingSchemeById',
	operations: [
		defineOperation({
			name: 'Get Numbering Scheme',
			value: 'getNumberingSchemeById',
			action: 'Get numbering scheme',
			description: 'Retrieve a numbering scheme and its fields by ID. Needs Vault 2027.2 or newer.',
			method: 'GET',
			path: '/vaults/{vaultId}/numbering-schemes/{numberingSchemeId}',
			fields: [
				vaultId,
				{
					displayName: 'Numbering Scheme Name or ID',
					name: 'numberingSchemeId',
					type: 'options',
					typeOptions: {
						loadOptionsDependsOn: ['vaultId'],
						loadOptions: listLoadOptions(
							`=${API_BASE}/vaults/{{$parameter["vaultId"]}}/numbering-schemes`,
							'={{$responseItem.name}} ({{$responseItem.entityClassId}})',
						),
					},
					required: true,
					default: '',
					description:
						'The numbering scheme to retrieve. Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>.',
					displayOptions: { hide: { vaultId: [''] } },
				},
			],
			response: 'single',
		}),
		defineOperation({
			name: 'Get Many Numbering Schemes',
			value: 'getNumberingSchemes',
			action: 'Get many numbering schemes',
			description:
				'Retrieve the numbering schemes in a vault, optionally for one entity class. Needs Vault 2027.2 or newer.',
			method: 'GET',
			path: '/vaults/{vaultId}/numbering-schemes',
			fields: [vaultId, entityClassFilter],
			query: { 'filter[entityClassId]': 'entityClassFilter' },
			response: 'collection',
		}),
	],
});
