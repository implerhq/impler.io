import { Group, Modal as MantineModal, Text, Title } from '@mantine/core';

import { Warning } from '@icons';
import { Button } from '@ui/Button';
import { colors } from '@config';

interface IPromptModalProps {
  opened: boolean;
  onCancel: () => void;
  onConfirm: () => void;
  title: string;
  subTitle: string;
  confirmLabel: string;
  cancelLabel: string;
}

// escape the text, then allow back only simple formatting tags used by the default texts
const ALLOWED_TAGS_REGEX = /&lt;(\/?)(b|strong|i|em|br)\s*\/?&gt;/gi;
const toSafeHtml = (text?: string) =>
  (text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
    .replace(ALLOWED_TAGS_REGEX, '<$1$2>');

export function ConfirmModal(props: IPromptModalProps) {
  const { opened, onCancel, onConfirm, title, subTitle, confirmLabel, cancelLabel } = props;

  return (
    <MantineModal centered opened={opened} onClose={onCancel} withCloseButton={false} padding="xl" size="lg">
      <Group spacing={0} style={{ flexDirection: 'column', textAlign: 'center' }}>
        <Warning fill={colors.red} styles={{ width: 40, height: 40 }} />
        <Title color={colors.red} order={3} mt="sm">
          {title}
        </Title>
        <Text color="dimmed" mb="sm" dangerouslySetInnerHTML={{ __html: toSafeHtml(subTitle) }} />
        <Group spacing="sm" style={{ flexDirection: 'row' }}>
          <Button onClick={onCancel} color="gray" variant="outline">
            {cancelLabel}
          </Button>
          <Button color="red" onClick={onConfirm}>
            {confirmLabel}
          </Button>
        </Group>
      </Group>
    </MantineModal>
  );
}
