import { useQuery } from '@tanstack/react-query';
import PageHeader from '../components/PageHeader';
import { useConnection } from '../contexts/ConnectionContext';
import { btnOutline } from '../utils/styles';
import { formatHex } from '@synapticon/motion-master-client';

export default function MetaObjectDataTypesPage() {
  const { api } = useConnection();

  const query = useQuery({
    queryKey: ['dataTypes'],
    queryFn: () => api.getObjectDataTypes(),
    staleTime: Infinity,
  });

  const types = query.data?.data ?? [];

  return (
    <div>
      <PageHeader
        eyebrow="Meta"
        title="Object Data Types"
        description={
          <>
            The data type codes of the CANopen over EtherCAT (CoE) object dictionary. The code is
            the 16-bit DataType field that a device returns with the description of an object. The
            codes come from <span className="font-mono">ETG.1000.6</span> Table 64 and{' '}
            <span className="font-mono">ETG.1020</span> Tables 119 to 121. The two documents
            disagree about 0x000B, and this list keeps the ETG.1000.6 meaning, UNICODE_STRING.
            ETG.1020 gives UNICODE_STRING the code 0x0268, which this list names WSTRING.
          </>
        }
      />
      <div className="p-4 sm:px-8 sm:py-7">
        <div className="flex justify-end mb-4">
          <button
            onClick={() => query.refetch()}
            disabled={query.isFetching}
            className={btnOutline}
          >
            {query.isFetching ? 'Loading…' : 'Refresh'}
          </button>
        </div>
        {query.isError && (
          <p className="text-xs text-status-bad font-mono">Failed to load data types.</p>
        )}
        {query.isSuccess && (
          <div className="border border-grey-200 overflow-x-auto">
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr className="border-b border-grey-200 bg-grey-50">
                  {['Code', 'Hex', 'Name', 'Bit Size'].map((h) => (
                    <th
                      key={h}
                      className="text-left px-4 py-2 font-display uppercase tracking-wide text-grey-600 font-medium whitespace-nowrap"
                    >
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {types.map((t) => (
                  <tr key={t.code} className="border-b border-grey-100 last:border-0">
                    <td className="px-4 py-2 font-mono">{t.code}</td>
                    <td className="px-4 py-2 font-mono">{formatHex(t.code, 4)}</td>
                    <td className="px-4 py-2 font-mono">{t.name}</td>
                    <td className="px-4 py-2 font-mono">{t.bitSize === 0 ? '—' : t.bitSize}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {query.isFetching && !query.data && <p className="text-xs text-grey-600">Loading…</p>}
      </div>
    </div>
  );
}
