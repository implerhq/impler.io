import { Injectable } from '@nestjs/common';
import { ITemplateSchemaItem } from '@impler/shared';

@Injectable()
export class ReanameFileHeadings {
  // works on the headings and schema the caller already read, so it does no DB read
  execute({ headings, templateColumnItems }: { headings: string[]; templateColumnItems: ITemplateSchemaItem[] }): {
    headings: string[];
  } {
    const newHeadings = [...headings];
    templateColumnItems.forEach((mapping) => {
      if (mapping.columnHeading) {
        const columnHeadingIndex = newHeadings.findIndex((heading) => heading === mapping.columnHeading);
        const keyHeadingIndex = newHeadings.findIndex((keyHeading) => keyHeading === mapping.key);
        if (keyHeadingIndex > -1 && columnHeadingIndex > -1) {
          [newHeadings[keyHeadingIndex], newHeadings[columnHeadingIndex]] = [
            newHeadings[columnHeadingIndex],
            newHeadings[keyHeadingIndex],
          ];
        } else if (columnHeadingIndex > -1) {
          newHeadings[columnHeadingIndex] = mapping.key;
        }
      }
    });

    return { headings: newHeadings };
  }
}
