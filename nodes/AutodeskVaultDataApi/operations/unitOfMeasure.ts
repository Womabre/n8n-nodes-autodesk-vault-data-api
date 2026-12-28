import { API_BASE } from '../utils/constants';
import { defineOperation, defineResource } from '../definition/defineOperation';
import { vaultId } from '../definition/fields';
import { listLoadOptions } from '../definition/loadOptions';

export const resource = defineResource({
	value: 'unitsOfMeasure',
	defaultOperation: 'getUnitOfMeasureById',
	operations: [
		defineOperation({
			name: 'Get Unit of Measure',
			value: 'getUnitOfMeasureById',
			action: 'Get unit of measure',
			description: 'Retrieve a unit of measure by its ID. Needs Vault 2027.2 or newer.',
			method: 'GET',
			path: '/vaults/{vaultId}/units-of-measure/{unitOfMeasureId}',
			fields: [
				vaultId,
				{
					displayName: 'Unit of Measure Name or ID',
					name: 'unitOfMeasureId',
					type: 'options',
					typeOptions: {
						loadOptionsDependsOn: ['vaultId'],
						loadOptions: listLoadOptions(
							`=${API_BASE}/vaults/{{$parameter["vaultId"]}}/units-of-measure`,
						),
					},
					required: true,
					default: '',
					description:
						'The unit of measure to retrieve. Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>.',
					displayOptions: { hide: { vaultId: [''] } },
				},
			],
			response: 'single',
		}),
		defineOperation({
			name: 'Get Many Units of Measure',
			value: 'getUnitsOfMeasure',
			action: 'Get many units of measure',
			description: 'Retrieve every unit of measure in a vault. Needs Vault 2027.2 or newer.',
			method: 'GET',
			path: '/vaults/{vaultId}/units-of-measure',
			fields: [vaultId],
			response: 'collection',
		}),
	],
});
