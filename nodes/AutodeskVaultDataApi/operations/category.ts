import { API_BASE } from '../utils/constants';
import { defineOperation, defineResource } from '../definition/defineOperation';
import { entityClassFilter, vaultId } from '../definition/fields';
import { listLoadOptions } from '../definition/loadOptions';

export const resource = defineResource({
	value: 'categories',
	defaultOperation: 'getCategoryById',
	operations: [
		defineOperation({
			name: 'Get Category',
			value: 'getCategoryById',
			action: 'Get category',
			description: 'Retrieve a category by its ID. Needs Vault 2027.2 or newer.',
			method: 'GET',
			path: '/vaults/{vaultId}/categories/{categoryId}',
			fields: [
				vaultId,
				{
					displayName: 'Category Name or ID',
					name: 'categoryId',
					type: 'options',
					typeOptions: {
						loadOptionsDependsOn: ['vaultId'],
						loadOptions: listLoadOptions(
							`=${API_BASE}/vaults/{{$parameter["vaultId"]}}/categories`,
							'={{$responseItem.name}} ({{$responseItem.entityClassBaseId}})',
						),
					},
					required: true,
					default: '',
					description:
						'The category to retrieve. Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>.',
					displayOptions: { hide: { vaultId: [''] } },
				},
			],
			response: 'single',
		}),
		defineOperation({
			name: 'Get Many Categories',
			value: 'getCategories',
			action: 'Get many categories',
			description:
				'Retrieve the categories in a vault, optionally for one entity class. Needs Vault 2027.2 or newer.',
			method: 'GET',
			path: '/vaults/{vaultId}/categories',
			fields: [vaultId, entityClassFilter],
			query: { 'filter[entityClassId]': 'entityClassFilter' },
			response: 'collection',
		}),
	],
});
