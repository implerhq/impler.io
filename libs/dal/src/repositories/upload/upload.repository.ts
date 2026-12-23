/* eslint-disable no-magic-numbers */
import { Types } from 'mongoose';
import { subMonths, subWeeks, subYears, format, subDays, min } from 'date-fns';

import { UserEntity } from '../user';
import { Upload } from './upload.schema';
import { Environment } from '../environment';
import { UploadEntity } from './upload.entity';
import { BaseRepository } from '../base-repository';
import { TemplateEntity, TemplateRepository } from '../template';

export class UploadRepository extends BaseRepository<UploadEntity> {
  // Labels the history list shows per template destination; any other value is shown as stored
  private static readonly DESTINATION_LABELS = new Map([
    ['frontend', 'Frontend'],
    ['webhook', 'Webhook'],
    ['bubble', 'Bubble.io'],
  ]);

  private templateRepository: TemplateRepository;
  constructor() {
    super(Upload, UploadEntity);
    this.templateRepository = new TemplateRepository();
  }
  // select / fileSelect narrow the upload and its uploaded file; leave them out to get the full upload, as before
  async getUploadProcessInformation(
    uploadId: string,
    { select, fileSelect = 'path originalName' }: { select?: string; fileSelect?: string | false } = {}
  ): Promise<UploadEntity> {
    const query = Upload.findById(uploadId, select);

    return await (fileSelect ? query.populate('_uploadedFileId', fileSelect) : query);
  }
  async getImportCount(_userId: string, startDate: Date, endDate: Date) {
    const userProjects = await Environment.find(
      {
        'apiKeys._userId': new Types.ObjectId(_userId),
      },
      '_projectId'
    );

    const projectIds = userProjects?.map((project) => project?._projectId);
    const templates = await this.templateRepository.find({ _projectId: { $in: projectIds } }, '_id');
    const templateIds = templates?.map((template) => template?._id?.toString());

    // Uploads are narrowed by the user's template ids and date first, so no upload is joined with templates
    const result = await this.aggregate([
      { $match: { _templateId: { $in: templateIds }, uploadedDate: { $gte: startDate, $lte: endDate } } },
      {
        $addFields: {
          statusCount: {
            totalRecords: '$totalRecords',
            status: '$status',
            uploadDate: '$uploadedDate',
          },
        },
      },
      {
        $group: {
          _id: {
            $dateToString: { date: '$uploadedDate', format: '%Y-%m-%d' },
          },
          records: {
            $addToSet: '$statusCount',
          },
        },
      },
      {
        $sort: {
          _id: 1,
        },
      },
    ]);

    return result;
  }
  // Yearly/monthly/weekly counts and the per-day feed of the last `days` days, from one read of templates and uploads
  async getStatsWithFeed(_projectId: string, days: number) {
    const now: number = Date.now();
    const yearBefore = subYears(now, 1);
    const monthBefore = subMonths(now, 1);
    const weekBefore = subWeeks(now, 1);
    const daysBefore = subDays(now, days);
    daysBefore.setDate(daysBefore.getDate() + 1);

    const templateIds = await this.templateRepository.getProjectTemplateIds(_projectId);

    const [facetResult] = await this.aggregate([
      {
        $match: {
          _templateId: {
            $in: templateIds,
          },
          createdAt: {
            $gte: min([yearBefore, daysBefore]),
          },
        },
      },
      {
        $facet: {
          stats: [
            { $match: { createdAt: { $gte: yearBefore } } },
            {
              $group: {
                _id: null,
                yearly: {
                  $sum: 1,
                },
                monthly: {
                  $sum: {
                    $cond: [
                      {
                        $gte: ['$createdAt', monthBefore],
                      },
                      1,
                      0,
                    ],
                  },
                },
                weekly: {
                  $sum: {
                    $cond: [
                      {
                        $gte: ['$createdAt', weekBefore],
                      },
                      1,
                      0,
                    ],
                  },
                },
              },
            },
          ],
          feed: [
            { $match: { createdAt: { $gte: daysBefore } } },
            {
              $group: {
                _id: {
                  $dateToString: {
                    format: '%d/%m/%Y',
                    date: '$createdAt',
                  },
                },
                count: {
                  $sum: 1,
                },
              },
            },
            {
              $project: {
                _id: 0,
                date: '$_id',
                count: 1,
              },
            },
          ],
        },
      },
    ]);

    const stats = facetResult?.stats?.[0] || {};
    const feedResult: { date: string; count: number }[] = facetResult?.feed || [];

    const resultObj = feedResult.reduce((acc, obj) => {
      acc[obj.date] = obj.count;

      return acc;
    }, []);
    const formattedResults = [];
    for (let i = 0; i < days; i++) {
      formattedResults.push({
        date: daysBefore.toLocaleDateString(),
        count: resultObj[format(daysBefore, 'dd/MM/yyyy')] || 0,
      });
      daysBefore.setDate(daysBefore.getDate() + 1);
    }

    return {
      stats: {
        yearly: stats.yearly || 0,
        monthly: stats.monthly || 0,
        weekly: stats.weekly || 0,
      },
      feed: formattedResults,
    };
  }
  async getList(_projectId: string, name?: string, date?: string, page?: number, limit?: number) {
    // Templates are read once here with the fields shown per row, instead of a $lookup per upload
    const templates = await this.templateRepository.find(
      {
        _projectId: new Types.ObjectId(_projectId),
        ...(name ? { name: { $regex: name || '', $options: 'i' } } : {}),
      },
      '_id name destination'
    );
    const templateById = new Map(templates?.map((template) => [template?._id?.toString(), template]));
    const templateIds = [...templateById.keys()];
    const dateLowerStart = date ? new Date(date) : undefined;
    const dateUpperEnd = date ? new Date(date) : undefined;
    if (dateUpperEnd) dateUpperEnd.setDate(dateUpperEnd.getDate() + 1);

    const results = await this.aggregate([
      {
        $match: {
          _templateId: {
            $in: templateIds,
          },
          ...(dateLowerStart &&
            dateUpperEnd && {
              uploadedDate: {
                $gte: dateLowerStart,
                $lt: dateUpperEnd,
              },
            }),
        },
      },

      {
        $addFields: {
          type: 'Manual',
          importType: 'Manual',
          sortDate: '$uploadedDate',
        },
      },

      {
        $unionWith: {
          coll: 'userjobs',
          pipeline: [
            {
              $match: {
                // Both id forms, so a job stored with a string template id still matches (indexed, no full scan)
                _templateId: {
                  $in: [...templateIds.map((id) => new Types.ObjectId(id)), ...templateIds],
                },
                ...(dateLowerStart &&
                  dateUpperEnd && {
                    nextRun: {
                      $gte: dateLowerStart,
                      $lt: dateUpperEnd,
                    },
                  }),
              },
            },
            {
              $addFields: {
                type: 'AutoImport',
                importType: 'AutoImport',
                uploadedDate: '$nextRun',
                sortDate: '$nextRun',
                totalRecords: { $ifNull: ['$totalRecords', 0] },
                validRecords: { $ifNull: ['$validRecords', 0] },
                invalidRecords: { $ifNull: ['$invalidRecords', 0] },
                originalFileName: { $concat: ['AutoImport: ', '$url'] },
                _templateId: '$_templateId',
              },
            },
          ],
        },
      },
      {
        $sort: {
          sortDate: -1,
        },
      },
      {
        $facet: {
          totalRecords: [
            {
              $group: {
                _id: null,
                count: { $sum: 1 },
              },
            },
          ],
          uploads: [
            // Apply pagination
            ...(typeof page === 'number' && typeof limit === 'number'
              ? [{ $skip: (page - 1) * limit }, { $limit: limit }]
              : []),
            // Project final fields; _templateId is kept only to attach the template below
            {
              $project: {
                _id: 1,
                _uploadedFileId: 1,
                name: 1,
                uploadedDate: 1,
                totalRecords: 1,
                validRecords: 1,
                invalidRecords: 1,
                originalFileName: 1,
                status: 1,
                type: 1,
                importType: 1,
                cron: 1,
                nextRun: 1,
                url: 1,
                externalUserId: 1,
                webhookLogs: 1,
                _templateId: 1,
              },
            },
          ],
        },
      },
    ]);

    if (!results[0]) return { totalRecords: 0, uploads: [] };
    const { totalRecords, uploads: result } = results[0];

    const uploads = result?.map(({ _templateId, ...upload }) => {
      const template = templateById.get(_templateId?.toString());
      const templateDestination = template?.destination;

      return {
        ...upload,
        ...(template && { _template: { name: template.name, destination: templateDestination } }),
        destination: UploadRepository.DESTINATION_LABELS.get(templateDestination) ?? templateDestination ?? 'Unknown',
      };
    });

    return {
      totalRecords: totalRecords[0] ? totalRecords[0].count : 0,
      uploads,
    };
  }
  // The project's first member (owner) is the user billed and emailed for its imports
  private async getUserFromProjectId(projectId: string): Promise<UserEntity> {
    const environment = await Environment.findOne({ _projectId: projectId }, 'apiKeys').populate({
      path: 'apiKeys._userId',
      select: 'email',
    });

    return environment?.apiKeys?.[0]?._userId as unknown as UserEntity;
  }

  private async getUserFromUploadId(uploadId: string): Promise<UserEntity> {
    const upload = await Upload.findById(uploadId, '_templateId').populate({
      path: '_templateId',
      select: '_projectId',
    });

    return this.getUserFromProjectId((upload?._templateId as unknown as TemplateEntity)?._projectId);
  }

  // For callers that already have the template's project id, so the upload is not read again
  async getUserEmailFromProjectId(projectId: string): Promise<string> {
    return (await this.getUserFromProjectId(projectId))?.email;
  }

  async getUserEmailFromUploadId(uploadId: string): Promise<string> {
    return (await this.getUserFromUploadId(uploadId))?.email;
  }
}
