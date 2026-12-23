import { useEffect, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { modals } from '@mantine/modals';
import { useForm } from 'react-hook-form';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { commonApi, notifyApiError } from '@libs/api';
import { notify } from '@libs/notify';
import { track } from '@libs/amplitude';
import { IColumn, IErrorObject } from '@impler/shared';
import { API_KEYS, MODAL_KEYS, MODAL_TITLES, NOTIFICATION_KEYS } from '@config';

import { useKeyboardEvent } from './useKeyboardEvent';
import { useUpdateBulkColumns } from './useUpdateBulkColumns';
import { ConfirmDelete } from '@components/imports/forms/ConfirmDelete';

const ColumnForm = dynamic(() => import('@components/imports/forms/ColumnForm').then((mod) => mod.ColumnForm), {
  ssr: false,
});

interface UseSchemaProps {
  templateId: string;
}

export function useSchema({ templateId }: UseSchemaProps) {
  const queryClient = useQueryClient();
  const [showAddRow, setShowAddRow] = useState(false);
  const validationRef = useRef<boolean | undefined>(undefined);
  const { register, control, watch, reset, setFocus, formState, getValues } = useForm<IColumn>({
    defaultValues: {
      type: 'String',
    },
  });
  const { data: columns, isLoading: isColumnListLoading } = useQuery<unknown, IErrorObject, IColumn[], string[]>(
    [API_KEYS.TEMPLATE_COLUMNS_LIST, templateId],
    () => commonApi<IColumn[]>(API_KEYS.TEMPLATE_COLUMNS_LIST as any, { parameters: [templateId] })
  );
  const { mutate: createColumn, isLoading: isColumnCreateLoading } = useMutation<
    IColumn,
    IErrorObject,
    IColumn,
    string[]
  >(
    [API_KEYS.COLUMN_CREATE, templateId],
    (data) => commonApi(API_KEYS.COLUMN_CREATE as any, { parameters: [templateId], body: data }),
    {
      onSuccess: (data) => {
        queryClient.refetchQueries([API_KEYS.TEMPLATE_COLUMNS_LIST, templateId]);
        track({
          name: 'COLUMN CREATE',
          properties: {
            columnType: data.type as string,
            hasExtraColumnKeys: false,
            isRequired: data.isRequired,
            isUnique: data.isUnique,
          } as {
            columnType: string;
            isRequired: boolean;
            isUnique: boolean;
            hasExtraColumnKeys: boolean;
          },
        });
        reset({
          name: undefined,
          key: undefined,
          description: undefined,
          type: 'String',
          alternateKeys: [],
          isRequired: false,
          isUnique: false,
          isFrozen: false,
          regex: undefined,
          delimiter: undefined,
          dateFormats: [],
          defaultValue: undefined,
          regexDescription: undefined,
          selectValues: [],
          allowMultiSelect: false,
        });
        setFocus('name');
      },
      onError: (error: IErrorObject) => {
        notify(NOTIFICATION_KEYS.COLUMN_ERRROR, {
          message: error.message,
        });
      },
    }
  );
  const { mutate: updateColumn } = useMutation<IColumn, IErrorObject, { id: string; data: IColumn }, string[]>(
    [API_KEYS.COLUMN_UPDATE],
    ({ id, data }) => commonApi(API_KEYS.COLUMN_UPDATE as any, { parameters: [id], body: data }),
    {
      onSuccess: () => {
        queryClient.invalidateQueries([API_KEYS.TEMPLATE_COLUMNS_LIST, templateId]);
        modals.close(MODAL_KEYS.COLUMN_UPDATE);
      },
      onError: (error: IErrorObject) => {
        notify(NOTIFICATION_KEYS.COLUMN_ERRROR, {
          message: error.message,
        });
      },
    }
  );
  const { mutate: onDelete } = useMutation<unknown, IErrorObject, string, string[]>(
    [API_KEYS.COLUMN_DELETE, templateId],
    (columnId) => commonApi(API_KEYS.COLUMN_DELETE as any, { parameters: [columnId] }),
    {
      onSuccess: () => {
        queryClient.invalidateQueries([API_KEYS.TEMPLATE_COLUMNS_LIST, templateId]);
      },
      onError: (error: IErrorObject) => notifyApiError(error),
    }
  );
  const { updateColumns } = useUpdateBulkColumns({ templateId });

  function onEditColumnClick(columnId: string) {
    const columnData = columns?.find((item) => item._id === columnId);
    if (columnData) {
      modals.open({
        size: '70%',
        trapFocus: true,
        withCloseButton: false,
        modalId: MODAL_KEYS.COLUMN_UPDATE,
        children: (
          <ColumnForm
            data={columnData}
            existingColumns={columns}
            onSubmit={(data) => {
              updateColumn({ id: columnId, data });
            }}
          />
        ),
      });
    }
  }
  function submitNewColumn(data: IColumn) {
    if (!data.key) data.key = data.name;
    const isDuplicateKey = columns?.some(
      (column) => column.key === data.key || (column.alternateKeys || []).includes(data.key)
    );
    if (isDuplicateKey) {
      notify(NOTIFICATION_KEYS.COLUMN_ERRROR, {
        message: `A column with key "${data.key}" already exists. Please choose a different name or key.`,
      });

      return;
    }
    createColumn(data);
  }
  /*
   * Single entry point for adding a column: the inline row only ever collects a starting
   * Name/Type, then this opens the full form so every column is created with the same
   * validation (duplicate keys, plan gating, etc.) regardless of how the user got there.
   */
  function onOpenAddColumnModal() {
    validationRef.current = true;
    const values = getValues();
    const columnData: Partial<IColumn> = { ...values, key: values.key || values.name };
    modals.open({
      size: '70%',
      trapFocus: true,
      withCloseButton: false,
      modalId: MODAL_KEYS.COLUMN_UPDATE,
      children: (
        <ColumnForm
          data={columnData}
          existingColumns={columns}
          onSubmit={(data) => {
            submitNewColumn(data);
            modals.close(MODAL_KEYS.COLUMN_UPDATE);
          }}
        />
      ),
    });
  }

  function onConfirmDelete(columnId: string) {
    modals.close(MODAL_KEYS.COLUMN_DELETE);
    onDelete(columnId);
  }
  function onMoveColumns(itemIndex: number, dropIndex: number) {
    if (columns) {
      const newColumns = [...columns];
      const moveItem = newColumns.splice(itemIndex, 1)[0];
      newColumns.splice(dropIndex, 0, moveItem);
      updateColumns(newColumns);
    }
  }
  function onDeleteColumnClick(columnId: string) {
    modals.open({
      modalId: MODAL_KEYS.COLUMN_DELETE,
      title: MODAL_TITLES.COLUMN_DELETE,
      children: <ConfirmDelete onConfirm={() => onConfirmDelete(columnId)} />,
    });
  }
  function onCancelAddColumn() {
    setShowAddRow(false);
    validationRef.current = false;
  }

  useEffect(() => {
    if (showAddRow) setFocus('name');
  }, [setFocus, showAddRow]);

  useKeyboardEvent('Escape', () => {
    if (!validationRef.current) onCancelAddColumn();
    else validationRef.current = false;
  });

  return {
    watch,
    control,
    columns,
    register,
    formState,
    getValues,
    showAddRow,
    validationRef,
    onMoveColumns,
    setShowAddRow,
    onEditColumnClick,
    onCancelAddColumn,
    onOpenAddColumnModal,
    onDeleteColumnClick,
    isColumnCreateLoading,
    isLoading: isColumnListLoading,
  };
}
