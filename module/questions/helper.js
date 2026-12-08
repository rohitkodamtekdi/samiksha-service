/**
 * name : questions/helper.js
 * author : Akash
 * created-date : 20-Jan-2019
 * Description : All questions related helper functionality.
 */

// Dependencies
let criteriaQuestionsHelper = require(MODULES_BASE_PATH + '/criteriaQuestions/helper');

// Dynamic Question Configuration - Load config once when module is loaded
const fs = require('fs');
const path = require('path');

let dynamicRequiredFields = [];
// Fallback required fields if config is unavailable
const DEFAULT_DYNAMIC_REQUIRED_FIELDS = ['apiEndPoint', 'apiLabelKey', 'apiValueKey'];

(function loadDynamicQuestionConfig() {
  let configFilePath;

  if (process.env.AUTH_CONFIG_FILE_PATH) {
    configFilePath = path.resolve(
      ROOT_PATH,
      process.env.AUTH_CONFIG_FILE_PATH
    );
  }

  if (configFilePath && fs.existsSync(configFilePath)) {
    try {
      const rawData = fs.readFileSync(configFilePath);
      const configData = JSON.parse(rawData);

      if (
          configData.dynamicQuestionConfig &&
          Array.isArray(configData.dynamicQuestionConfig.requiredFields) &&
          configData.dynamicQuestionConfig.requiredFields.length > 0
      ) {
        dynamicRequiredFields = configData.dynamicQuestionConfig.requiredFields;
      } else {
        console.warn(
          '[DynamicQuestionConfig] requiredFields missing/empty, using default required fields'
        );
        dynamicRequiredFields = DEFAULT_DYNAMIC_REQUIRED_FIELDS;
      }     
    } catch (error) {
      console.error(
        '[DynamicQuestionConfig] Error reading config.json:',
        error
      );
      dynamicRequiredFields = DEFAULT_DYNAMIC_REQUIRED_FIELDS;
    }
  } else {
    console.error(
      '[DynamicQuestionConfig] config.json not found, using default required fields'
    );
    dynamicRequiredFields = DEFAULT_DYNAMIC_REQUIRED_FIELDS;
  }
})();


/**
 * Questions
 * @class
 */
module.exports = class QuestionsHelper {
  /**
   * create questions.
   * @method
   * @name createQuestions
   * @param {Object} parsedQuestion -parsed question.
   * @param {Object} questionCollection - question data if it exists in the database.
   * @param {Object} criteriaObject - question criteria.
   * @param {Object} evidenceCollectionMethodObject - question evidence method
   * @param {Object} questionSection - question section
   * @param {Array} profileFields - profile fields of the particular entity type.
   * @returns {Object} consisting of SYSTEM_ID(if question is created than SYSTEM_ID
   * will have value else error message will be present in SYSTEM_ID)
   */

  static createQuestions(
    parsedQuestion,
    questionCollection,
    criteriaObject,
    evidenceCollectionMethodObject,
    questionSection,
    profileFields,
    tenantFilter
  ) {
    let csvArray = new Array();

    return new Promise(async (resolve, reject) => {
      try {
        let questionDataModel = Object.keys(questionsSchema.schema);

        let includeFieldByDefault = {
          remarks: '',
          value: '',
          usedForScoring: '',
          questionType: 'auto',
          deleted: false,
          canBeNotApplicable: 'false',
          isCompleted: false,
          value: '',
        };

        let fieldNotIncluded = ['instanceIdentifier', 'dateFormat', 'autoCapture', 'isAGeneralQuestion'];

        let resultQuestion;

        let csvResult = {};

        if (questionCollection && questionCollection[parsedQuestion['externalId']]) {
          csvResult['internal id'] = 'Question already exists';
        } else {
          let allValues = {};

          Object.keys(includeFieldByDefault).forEach((eachFieldToBeIncluded) => {
            allValues[eachFieldToBeIncluded] = includeFieldByDefault[eachFieldToBeIncluded];
          });

          allValues['visibleIf'] = new Array();
          allValues['question'] = new Array();

          let evidenceMethod = parsedQuestion['evidenceMethod'];

          if (parsedQuestion['hasAParentQuestion'] !== 'YES') {
            allValues.visibleIf = '';
          } else {
            let operator =
              parsedQuestion['parentQuestionOperator'] == 'EQUALS'
                ? (parsedQuestion['parentQuestionOperator'] = '===')
                : parsedQuestion['parentQuestionOperator'];

            allValues.visibleIf.push({
              operator: operator,
              value: parsedQuestion.parentQuestionValue,
              _id: questionCollection[parsedQuestion['parentQuestionId']]._id,
            });
          }

          allValues.question.push(parsedQuestion['question0'], parsedQuestion['question1']);

          // Generate Validation
          if (parsedQuestion['responseType'] !== '') {
            allValues['validation'] = {};
            allValues['validation']['required'] = this.convertStringToBoolean(
              gen.utils.lowerCase(parsedQuestion['validation']),
            );

            if (parsedQuestion['responseType'] == 'matrix') {
              allValues['instanceIdentifier'] = parsedQuestion['instanceIdentifier'];
            }
            if (parsedQuestion['responseType'] == 'date') {
              allValues['dateFormat'] = parsedQuestion.dateFormat;
              allValues['autoCapture'] = this.convertStringToBoolean(gen.utils.lowerCase(parsedQuestion.autoCapture));
              allValues['validation']['max'] = parsedQuestion.validationMax;
              allValues['validation']['min'] = parsedQuestion.validationMin
                ? parsedQuestion.validationMin
                : (parsedQuestion.validationMin = '');
            }

            if (parsedQuestion['responseType'] == 'number') {
              allValues['validation']['IsNumber'] = gen.utils.lowerCase(parsedQuestion['validationIsNumber']);

              if (parsedQuestion['validationRegex'] == 'IsNumber') {
                allValues['validation']['regex'] = '^[0-9s]*$';
              }
            }

            if (parsedQuestion['responseType'] == 'slider') {
              if (parsedQuestion['validationRegex'] == 'IsNumber') {
                allValues['validation']['regex'] = '^[+-]?d+(.d+)?$';
              }
              allValues['validation']['max'] = parsedQuestion.validationMax;
              allValues['validation']['min'] = parsedQuestion.validationMin
                ? parsedQuestion.validationMin
                : (parsedQuestion.validationMin = '');
            }

            /**
             * Handle dynamic/API-driven questions
             * metaInformation is populated ONLY when requireDynamicAnswers = true
             */
            const isDynamicQuestion = this.convertStringToBoolean(gen.utils.lowerCase(parsedQuestion.requireDynamicAnswers || ""));
             
            // Explicitly set requireDynamicAnswers in allValues
            allValues.requireDynamicAnswers = isDynamicQuestion;

            if (isDynamicQuestion) {

              /**
               * Mandatory field validation (from config.json)
               */
              const requiredFields = dynamicRequiredFields;

              const missingFields = requiredFields.filter(
                field =>
                  !parsedQuestion[field] ||
                  String(parsedQuestion[field]).trim() === ''
              );

              if (missingFields.length) {
                throw new Error(
                  `Invalid dynamic question config. Missing: ${missingFields.join(', ')}`
                );
              }

              // Preserve any existing validation properties, ensure required is set
              allValues.validation = allValues.validation || {};
              allValues.validation.required = this.convertStringToBoolean(
                gen.utils.lowerCase(parsedQuestion.validation)
              );

              /**
               * Attach metaInformation
               */
              const metaConfig = {
                // Required fields (already validated above)
                apiEndPoint: parsedQuestion.apiEndPoint,
                mapping: {
                  label: parsedQuestion.apiLabelKey,
                  value: parsedQuestion.apiValueKey
                },
                // Optional string fields: store blank string if not provided
                apiDomain: parsedQuestion.apiDomain || '',
                apiMethod: parsedQuestion.apiMethod || 'GET'
              };

              // Optional: headers - only include if provided and valid JSON, otherwise use default empty object
              if (parsedQuestion.apiHeaders && String(parsedQuestion.apiHeaders).trim() !== '') {
                try {
                  const parsedHeaders = JSON.parse(parsedQuestion.apiHeaders);
                  if (parsedHeaders && typeof parsedHeaders === 'object') {
                    metaConfig.headers = parsedHeaders;
                  } else {
                    metaConfig.headers = {};
                  }
                } catch (e) {
                  // Invalid JSON, use default empty object
                  metaConfig.headers = {};
                }
              } else {
                metaConfig.headers = {};
              }

              // Optional: Search configuration
              const searchEnabled = this.convertStringToBoolean(
                gen.utils.lowerCase(parsedQuestion.searchEnabled)
              );
              metaConfig.searchEnabled = searchEnabled;

              if (searchEnabled) {
                if (!parsedQuestion.apiSearchParam || String(parsedQuestion.apiSearchParam).trim() === '') {
                  throw new Error('Invalid dynamic question config. Missing: apiSearchParam');
                }
                metaConfig.search = { param: parsedQuestion.apiSearchParam };
              }
              
              // Optional: Pagination configuration
              const paginationEnabled = this.convertStringToBoolean(
                gen.utils.lowerCase(parsedQuestion.paginationEnabled)
              );
              metaConfig.paginationEnabled = paginationEnabled;

              // Only include pagination object if apiPageParam is provided
              const parsedLimit = Number(parsedQuestion.apiDefaultLimit);
              if (paginationEnabled) {
                if (!parsedQuestion.apiPageParam || String(parsedQuestion.apiPageParam).trim() === '') {
                  throw new Error('Invalid dynamic question config. Missing: apiPageParam');
                }
                metaConfig.pagination = {
                  pageParam: parsedQuestion.apiPageParam,
                  limitParam: parsedQuestion.apiLimitParam || 'limit',
                  defaultLimit: (parsedQuestion.apiDefaultLimit && !isNaN(parsedLimit) && parsedLimit > 0)
                    ? parsedLimit
                    : 20
                };
              }

              allValues.metaInformation = {
                config: metaConfig
              };
            }

          }

          allValues['fileName'] = [];
          allValues['file'] = {};

          if (parsedQuestion['file'] != 'NA') {
            allValues.file['required'] = this.convertStringToBoolean(
              gen.utils.lowerCase(parsedQuestion['fileIsRequired']),
            );
            allValues.file['type'] = new Array();
            let allowedFileUploads = this.allowedFileUploads();
            parsedQuestion['fileUploadType'].split(',').forEach((fileType) => {
              if (allowedFileUploads[fileType] && allowedFileUploads[fileType] != '') {
                allValues.file.type.push(allowedFileUploads[fileType]);
              }
            });
            allValues.file['minCount'] = parseInt(parsedQuestion['minFileCount']);
            allValues.file['maxCount'] = parseInt(parsedQuestion['maxFileCount']);
            allValues.file['caption'] = parsedQuestion['caption'];
          }

          allValues['questionGroup'] = parsedQuestion['questionGroup'].split(',');

          let allowedBlankValueCount = 10;
          let blankValueCount = 0;

          allValues['options'] = new Array();

          // Adding data in options field
          for (let pointerToResponseCount = 1; pointerToResponseCount < 1000; pointerToResponseCount++) {
            let optionValue = 'R' + pointerToResponseCount;
            let optionHint = 'R' + pointerToResponseCount + '-hint';
            let optionScore = 'R' + pointerToResponseCount + '-score';

            if (parsedQuestion[optionValue] && parsedQuestion[optionValue] != '') {
              let eachOption = {
                value: optionValue,
                label: parsedQuestion[optionValue],
              };
              if (parsedQuestion[optionHint] && parsedQuestion[optionHint] != '') {
                eachOption.hint = parsedQuestion[optionHint];
              }

              if (parsedQuestion[optionScore] && !isNaN(Math.round(parsedQuestion[optionScore]))) {
                eachOption.score = Math.round(parsedQuestion[optionScore]);
              }

              allValues.options.push(eachOption);
            } else {
              blankValueCount += 1;
              if (blankValueCount >= allowedBlankValueCount) {
                break;
              }
            }
          }

          allValues['sliderOptions'] = new Array();
          blankValueCount = 0;
          // Adding data in slider options field
          for (let pointerToResponseCount = 1; pointerToResponseCount < 1000; pointerToResponseCount++) {
            let optionValue = 'slider-value-' + pointerToResponseCount;
            let optionScore = 'slider-value-' + pointerToResponseCount + '-score';

            if (parsedQuestion[optionValue] && parsedQuestion[optionValue] != '') {
              let eachOption = {
                value: parseFloat(parsedQuestion[optionValue]),
              };
              if (parsedQuestion[optionScore] && !isNaN(Math.round(parsedQuestion[optionScore]))) {
                eachOption.score = Math.round(parsedQuestion[optionScore]);
              }

              allValues.sliderOptions.push(eachOption);
            } else {
              blankValueCount += 1;
              if (blankValueCount >= allowedBlankValueCount) {
                break;
              }
            }
          }

          let booleanData = this.booleanData(questionsSchema.schema);

          Object.keys(parsedQuestion).forEach((parsedQuestionData) => {
            if (
              !fieldNotIncluded.includes(parsedQuestionData) &&
              !allValues[parsedQuestionData] &&
              questionDataModel.includes(parsedQuestionData)
            ) {
              if (booleanData.includes(parsedQuestionData)) {
                allValues[parsedQuestionData] = this.convertStringToBoolean(parsedQuestion[parsedQuestionData]);
              } else {
                allValues[parsedQuestionData] = parsedQuestion[parsedQuestionData];
              }
            }
          });

          // <- Add entityField name in question document. Entity field name provided
          // in the csv should exists in the profileFields of the particular entityType.

          allValues['entityFieldName'] = '';
          allValues['tenantId'] =tenantFilter.tenantId
          allValues['orgId'] =tenantFilter.orgId[0]
          if (parsedQuestion.entityFieldName && profileFields.includes(parsedQuestion.entityFieldName)) {
            allValues['entityFieldName'] = parsedQuestion.entityFieldName;
          }

          let createQuestion = await database.models.questions.create(allValues);

          if (!createQuestion._id) {
            csvResult['_SYSTEM_ID'] = 'Not Created';
          } else {
            resultQuestion = createQuestion;
            csvResult['_SYSTEM_ID'] = createQuestion._id;

            if (parsedQuestion['parentQuestionId'] != '') {
              let queryParentQuestionObject = {
                _id: questionCollection[parsedQuestion['parentQuestionId']]._id,
                tenantId: tenantFilter.tenantId
              };

              let updateParentQuestionObject = {};

              updateParentQuestionObject.$push = {
                ['children']: createQuestion._id,
              };

              await database.models.questions.findOneAndUpdate(queryParentQuestionObject, updateParentQuestionObject);
            }

            if (parsedQuestion['instanceParentQuestionId'] != 'NA') {
              let queryInstanceParentQuestionObject = {
                _id: questionCollection[parsedQuestion['instanceParentQuestionId']]._id,
                tenantId: tenantFilter.tenantId
              };

              let updateInstanceParentQuestionObject = {};

              updateInstanceParentQuestionObject.$push = {
                ['instanceQuestions']: createQuestion._id,
              };

              await database.models.questions.findOneAndUpdate(
                queryInstanceParentQuestionObject,
                updateInstanceParentQuestionObject,
              );
            }

            let newCriteria = await database.models.criteria.findOne(
              {
                _id: criteriaObject[parsedQuestion['criteriaExternalId']]._id,
                tenantId: tenantFilter.tenantId
              },
              {
                evidences: 1,
              },
            );

            let criteriaEvidences = newCriteria.evidences;
            let indexOfEvidenceMethodInCriteria = criteriaEvidences.findIndex(
              (evidence) => evidence.code === evidenceMethod,
            );

            if (indexOfEvidenceMethodInCriteria < 0) {
              evidenceCollectionMethodObject[evidenceMethod]['sections'] = new Array();
              criteriaEvidences.push(evidenceCollectionMethodObject[evidenceMethod]);
              indexOfEvidenceMethodInCriteria = criteriaEvidences.length - 1;
            }

            let indexOfSectionInEvidenceMethod = criteriaEvidences[indexOfEvidenceMethodInCriteria].sections.findIndex(
              (section) => section.code === questionSection,
            );

            if (indexOfSectionInEvidenceMethod < 0) {
              criteriaEvidences[indexOfEvidenceMethodInCriteria].sections.push({
                code: questionSection,
                questions: new Array(),
              });
              indexOfSectionInEvidenceMethod = criteriaEvidences[indexOfEvidenceMethodInCriteria].sections.length - 1;
            }

            criteriaEvidences[indexOfEvidenceMethodInCriteria].sections[indexOfSectionInEvidenceMethod].questions.push(
              createQuestion._id,
            );

            let queryCriteriaObject = {
              _id: newCriteria._id,
              tenantId: tenantFilter.tenantId
            };

            let updateCriteriaObject = {};
            updateCriteriaObject.$set = {
              ['evidences']: criteriaEvidences,
            };

            await database.models.criteria.findOneAndUpdate(queryCriteriaObject, updateCriteriaObject);

            await criteriaQuestionsHelper.createOrUpdate(newCriteria._id, true,tenantFilter);
          }
        }

        csvResult['Question External Id'] = parsedQuestion['externalId'];
        csvResult['Question Name'] = parsedQuestion['question0'];
        csvArray.push(csvResult);

        return resolve({
          total: csvArray,
          result: resultQuestion,
        });
      } catch (error) {
        console.log(error);
        return reject(error);
      }
    });
  }

  /**
   * update questions.
   * @method
   * @name updateQuestion
   * @param {Object} parsedQuestion -parsed question.
   * @param {Array} profileFields - profile fields of the particular entity type.
   * @returns {Object} consisting of UPDATE_STATUS
   */

  static updateQuestion(parsedQuestion, profileFields) {
    return new Promise(async (resolve, reject) => {
      try {
        let questionDataModel = Object.keys(questionsSchema.schema);

        let existingQuestion = await database.models.questions
          .findOne(
            { _id: ObjectId(parsedQuestion['_SYSTEM_ID']) },
            {
              createdAt: 0,
              updatedAt: 0,
            },
          )
          .lean();

        if (parsedQuestion['_parentQuestionId'] == '') {
          existingQuestion.visibleIf = '';
        } else {
          let operator =
            parsedQuestion['parentQuestionOperator'] == 'EQUALS'
              ? (parsedQuestion['parentQuestionOperator'] = '===')
              : parsedQuestion['parentQuestionOperator'];

          existingQuestion.visibleIf = new Array();

          existingQuestion.visibleIf.push({
            operator: operator,
            value: parsedQuestion.parentQuestionValue,
            _id: ObjectId(parsedQuestion['_parentQuestionId']),
          });
        }

        if (parsedQuestion['question0'] !== undefined) {
          existingQuestion.question[0] = parsedQuestion['question0'];
        }

        if (parsedQuestion['question1'] !== undefined) {
          existingQuestion.question[1] = parsedQuestion['question1'];
        }

        if (parsedQuestion['responseType'] !== '') {
          existingQuestion['responseType'] = parsedQuestion['responseType'];
          existingQuestion['validation'] = {};
          existingQuestion['validation']['required'] = this.convertStringToBoolean(
            gen.utils.lowerCase(parsedQuestion['validation']),
          );

          if (parsedQuestion['responseType'] == 'matrix') {
            existingQuestion['instanceIdentifier'] = parsedQuestion['instanceIdentifier'];
          }

          if (parsedQuestion['responseType'] == 'date') {
            existingQuestion['dateFormat'] = parsedQuestion.dateFormat;
            existingQuestion['autoCapture'] = this.convertStringToBoolean(
              gen.utils.lowerCase(parsedQuestion.autoCapture),
            );
            existingQuestion['validation']['max'] = parsedQuestion.validationMax;
            existingQuestion['validation']['min'] = parsedQuestion.validationMin
              ? parsedQuestion.validationMin
              : (parsedQuestion.validationMin = '');
          }

          if (parsedQuestion['responseType'] == 'number') {
            existingQuestion['validation']['IsNumber'] = gen.utils.lowerCase(parsedQuestion['validationIsNumber']);

            if (parsedQuestion['validationRegex'] == 'IsNumber') {
              existingQuestion['validation']['regex'] = '^[0-9s]*$';
            }
          }

          if (parsedQuestion['responseType'] == 'slider') {
            if (parsedQuestion['validationRegex'] == 'IsNumber') {
              existingQuestion['validation']['regex'] = '^[+-]?d+(.d+)?$';
            }
            existingQuestion['validation']['max'] = parsedQuestion.validationMax;
            existingQuestion['validation']['min'] = parsedQuestion.validationMin ? parsedQuestion.validationMin : '';
          }

          delete parsedQuestion['validation'];
        }

        existingQuestion['fileName'] = new Array();
        existingQuestion['file'] = {};

        if (parsedQuestion['file'] != 'NA') {
          existingQuestion.file['required'] = this.convertStringToBoolean(
            gen.utils.lowerCase(parsedQuestion['fileIsRequired']),
          );
          existingQuestion.file['type'] = new Array();
          let allowedFileUploads = this.allowedFileUploads();
          parsedQuestion['fileUploadType'].split(',').forEach((fileType) => {
            if (allowedFileUploads[fileType] && allowedFileUploads[fileType] != '') {
              existingQuestion.file.type.push(allowedFileUploads[fileType]);
            }
          });
          existingQuestion.file['minCount'] = parseInt(parsedQuestion['minFileCount']);
          existingQuestion.file['maxCount'] = parseInt(parsedQuestion['maxFileCount']);
          existingQuestion.file['caption'] = parsedQuestion['caption'];

          parsedQuestion['file'] = existingQuestion.file;
        } else {
          existingQuestion['file'] = parsedQuestion['file'] = {};
        }

        if (parsedQuestion['questionGroup']) {
          existingQuestion['questionGroup'] = parsedQuestion['questionGroup'] =
            parsedQuestion['questionGroup'].split(',');
        }

        let allowedBlankValueCount = 10;
        let blankValueCount = 0;

        existingQuestion['options'] = new Array();

        // Adding data in options field
        for (let pointerToResponseCount = 1; pointerToResponseCount < 1000; pointerToResponseCount++) {
          let optionValue = 'R' + pointerToResponseCount;
          let optionHint = 'R' + pointerToResponseCount + '-hint';
          let optionScore = 'R' + pointerToResponseCount + '-score';

          if (parsedQuestion[optionValue] && parsedQuestion[optionValue] != '') {
            let eachOption = {
              value: optionValue,
              label: parsedQuestion[optionValue],
            };
            if (parsedQuestion[optionHint] && parsedQuestion[optionHint] != '') {
              eachOption.hint = parsedQuestion[optionHint];
            }
            if (parsedQuestion[optionScore] && !isNaN(Math.round(parsedQuestion[optionScore]))) {
              eachOption.score = Math.round(parsedQuestion[optionScore]);
            }
            existingQuestion.options.push(eachOption);
          } else {
            blankValueCount += 1;
            if (blankValueCount >= allowedBlankValueCount) {
              break;
            }
          }
        }

        existingQuestion['sliderOptions'] = new Array();

        blankValueCount = 0;
        // Adding data in slider options field
        for (let pointerToResponseCount = 1; pointerToResponseCount < 1000; pointerToResponseCount++) {
          let optionValue = 'slider-value-' + pointerToResponseCount;
          let optionScore = 'slider-value-' + pointerToResponseCount + '-score';

          if (parsedQuestion[optionValue] && parsedQuestion[optionValue] != '') {
            let eachOption = {
              value: parseFloat(parsedQuestion[optionValue]),
            };
            if (parsedQuestion[optionScore] && !isNaN(Math.round(parsedQuestion[optionScore]))) {
              eachOption.score = Math.round(parsedQuestion[optionScore]);
            }
            existingQuestion.sliderOptions.push(eachOption);
          } else {
            blankValueCount += 1;
            if (blankValueCount >= allowedBlankValueCount) {
              break;
            }
          }
        }

        let booleanData = this.booleanData(questionsSchema.schema);

        Object.keys(parsedQuestion).forEach((parsedQuestionData) => {
          if (!_.startsWith(parsedQuestionData, '_') && questionDataModel.includes(parsedQuestionData)) {
            if (booleanData.includes(parsedQuestionData)) {
              existingQuestion[parsedQuestionData] = this.convertStringToBoolean(parsedQuestion[parsedQuestionData]);
            } else {
              existingQuestion[parsedQuestionData] = parsedQuestion[parsedQuestionData];
            }
          }
        });

        // <- Add entityField name in question document. Entity field name provided
        // in the csv should exists in the profileFields of the particular entityType.

        existingQuestion['entityFieldName'] = '';

        if (parsedQuestion.entityFieldName && profileFields.includes(parsedQuestion.entityFieldName)) {
          existingQuestion['entityFieldName'] = parsedQuestion.entityFieldName;
        }

        let updateQuestion = await database.models.questions.findOneAndUpdate(
          { _id: existingQuestion._id },
          existingQuestion,
          { _id: 1 },
        );

        if (!updateQuestion._id) {
          parsedQuestion['UPDATE_STATUS'] = 'Question Not Updated';
        } else {
          parsedQuestion['UPDATE_STATUS'] = 'Success';

          if (parsedQuestion['_parentQuestionId'] != '') {
            await database.models.questions.findOneAndUpdate(
              {
                _id: parsedQuestion['_parentQuestionId'],
              },
              {
                $addToSet: {
                  ['children']: updateQuestion._id,
                },
              },
              {
                _id: 1,
              },
            );
          }

          if (parsedQuestion['_instanceParentQuestionId'] != '' && parsedQuestion['responseType'] != 'matrix') {
            await database.models.questions.findOneAndUpdate(
              {
                _id: parsedQuestion['_instanceParentQuestionId'],
                responseType: 'matrix',
              },
              {
                $addToSet: {
                  ['instanceQuestions']: updateQuestion._id,
                },
              },
              {
                _id: 1,
              },
            );
          }

          if (
            parsedQuestion['_setQuestionInCriteria'] &&
            parsedQuestion['_criteriaInternalId'] != '' &&
            parsedQuestion['_evidenceMethodCode'] != '' &&
            parsedQuestion['_sectionCode'] != ''
          ) {
            let criteriaToUpdate = await database.models.criteria.findOne(
              {
                _id: ObjectId(parsedQuestion['_criteriaInternalId']),
              },
              {
                evidences: 1,
              },
            );

            let evidenceMethod = parsedQuestion['_evidenceMethodCode'];

            let criteriaEvidences = criteriaToUpdate.evidences;
            let indexOfEvidenceMethodInCriteria = criteriaEvidences.findIndex(
              (evidence) => evidence.code === evidenceMethod,
            );

            if (indexOfEvidenceMethodInCriteria < 0) {
              criteriaEvidences.push({
                code: evidenceMethod,
                sections: new Array(),
              });
              indexOfEvidenceMethodInCriteria = criteriaEvidences.length - 1;
            }

            let questionSection = parsedQuestion['_sectionCode'];

            let indexOfSectionInEvidenceMethod = criteriaEvidences[indexOfEvidenceMethodInCriteria].sections.findIndex(
              (section) => section.code === questionSection,
            );

            if (indexOfSectionInEvidenceMethod < 0) {
              criteriaEvidences[indexOfEvidenceMethodInCriteria].sections.push({
                code: questionSection,
                questions: new Array(),
              });
              indexOfSectionInEvidenceMethod = criteriaEvidences[indexOfEvidenceMethodInCriteria].sections.length - 1;
            }

            criteriaEvidences[indexOfEvidenceMethodInCriteria].sections[indexOfSectionInEvidenceMethod].questions.push(
              updateQuestion._id,
            );

            let queryCriteriaObject = {
              _id: criteriaToUpdate._id,
            };

            let updateCriteriaObject = {};
            updateCriteriaObject.$set = {
              ['evidences']: criteriaEvidences,
            };

            await database.models.criteria.findOneAndUpdate(queryCriteriaObject, updateCriteriaObject);
          }

          await criteriaQuestionsHelper.createOrUpdate(parsedQuestion['_criteriaInternalId'], true);
        }

        return resolve(parsedQuestion);
      } catch (error) {
        return reject(error);
      }
    });
  }

  /**
   * Default boolean data needed for creating question.
   * @method
   * @name booleanData
   * @param questionSchemaData - All questions schema
   * @returns {Array} Boolean data.
   */

  static booleanData(questionSchemaData) {
    let questionsSchema = Object.keys(questionSchemaData);

    let booleanQuestions = [];

    questionsSchema.forEach((questionSchema) => {
      let currentSchema = questionSchemaData[questionSchema];

      if (currentSchema.hasOwnProperty('default') && typeof currentSchema.default === 'boolean') {
        booleanQuestions.push(questionSchema);
      }
    });

    return booleanQuestions;
  }

  /**
   * Convert string to boolean.
   * @method
   * @name convertStringToBoolean
   * @param {String} stringData -String data.
   * @returns {Boolean}
   */

  static convertStringToBoolean(stringData) {
    let stringToBoolean = stringData === 'TRUE' || stringData === 'true';
    return stringToBoolean;
  }

  /**
   * Default file types.
   * @method
   * @name allowedFileUploads
   * @param {String} stringData -String data.
   * @returns {Oject} all file types
   */

  static allowedFileUploads() {
    // Key is what is supplied in CSV and value is what is sent to app
    let fileTypes = {
      'image/jpeg': 'image/jpeg',
      aif: 'aif',
      cda: 'cda',
      mp3: 'mp3',
      mpa: 'mpa',
      ogg: 'ogg',
      wav: 'wav',
      wma: 'wma',
      mp4: 'mp4',
      mp3: 'mp3',
      wmv: 'wmv',
      webm: 'webm',
      flv: 'flv',
      avi: 'avi',
      '3gp': '3gp',
      ogg: 'ogg',
      ppt: 'ppt',
      pptx: 'pptx',
      pps: 'pps',
      ppsx: 'ppsx',
      pdf: 'pdf',
      docx: 'docx',
      doc: 'doc',
      docm: 'docm',
      dotx: 'dotx',
      xls: 'xls',
      xlsx: 'xlsx',
    };

    return fileTypes;
  }

  /**
   * Question data from database.
   * @method
   * @name questionDocument
   * @param {String} [questionFilter = "all"] -filter query.
   * @param {Array} [fieldsArray = "all"] -projected fields.
   * @param {Array} [skipFields = "none"] - fields to be skipped.
   * @returns {Array} question data.
   */

  static questionDocument(questionFilter = 'all', fieldsArray = 'all', skipFields = 'none') {
    return new Promise(async (resolve, reject) => {
      try {
        let queryObject = questionFilter != 'all' ? questionFilter : {};

        let projectionObject = {};

        if (fieldsArray != 'all') {
          fieldsArray.forEach((field) => {
            projectionObject[field] = 1;
          });
        }

        if (skipFields != 'none') {
          skipFields.forEach((element) => {
            projection[element] = 0;
          });
        }

        let questionDocuments = await database.models.questions.find(queryObject, projectionObject).lean();

        return resolve(questionDocuments);
      } catch (error) {
        return reject(error);
      }
    });
  }

  /**
   * Create Question data.
   * @method
   * @name create
   * @param {Object} questionData -question documents
   * @returns {Array} question data.
   */

  static make(questionData) {
    return new Promise(async (resolve, reject) => {
      try {
        let createQuestion;
        if (Array.isArray(questionData) && questionData.length > 0) {
          let questions = await database.models.questions.insertMany(questionData);
          createQuestion = questions;
        } else {
          createQuestion = await database.models.questions.create(questionData);
        }
        return resolve(createQuestion);
      } catch (error) {
        return reject(error);
      }
    });
  }

  /**
   * Create duplicate questions.
   * @method
   * @name duplicate
   * @param {Array} criteriaIds - Array of solution's criteria Id's
   * @returns {Object}  old and new Mapped question id object.
   */

  static duplicate(criteriaIds = [],tenantAndOrgInfo) {
    return new Promise(async (resolve, reject) => {
      try {
        if (!criteriaIds.length) {
          throw new Error(messageConstants.apiResponses.CRITERIA_ID_REQUIRED);
        }

        let criteriaDocuments = await database.models.criteria.find({
           _id: { $in: criteriaIds }, 
           tenantId: tenantAndOrgInfo.tenantId
         }, ['evidences']);

        if (!criteriaDocuments.length) {
          throw new Error(messageConstants.apiResponses.CRITERIA_NOT_FOUND);
        }

        let questionIds = await gen.utils.getAllQuestionId(criteriaDocuments);

        if (!questionIds.length) {
          throw new Error(messageConstants.apiResponses.QUESTION_ID_NOT_FOUND);
        }

        let questionIdMap = {};
        let questionExternalIdMap = {};

        let questionDocuments = await this.questionDocument({
           _id: { $in: questionIds }, 
           tenantId: tenantAndOrgInfo.tenantId
        });

        if (!questionDocuments.length) {
          throw new Error(messageConstants.apiResponses.QUESTION_NOT_FOUND);
        }

        let newQuestionDocuments = [];

        await Promise.all(
          questionDocuments.map(async (question) => {
            let newExternalId = question.externalId + '-' + gen.utils.epochTime();
            questionExternalIdMap[question.externalId] = newExternalId;
            question.externalId = newExternalId;
            question.createdFromQuestionId = question._id;
            question.tenantId=tenantAndOrgInfo.tenantId
            question.orgId = tenantAndOrgInfo.orgId[0]
            let newQuestion = await this.make(_.omit(question, ['_id']),tenantAndOrgInfo);

            if (newQuestion._id) {
              questionIdMap[question._id.toString()] = newQuestion._id;

              if (
                newQuestion.children.length > 0 ||
                newQuestion.instanceQuestions.length > 0 ||
                newQuestion.visibleIf.length > 0
              ) {
                newQuestionDocuments.push(newQuestion);
              }
            }
          }),
        );

        if (newQuestionDocuments.length > 0) {
          for (let pointerToQuestion = 0; pointerToQuestion < newQuestionDocuments.length; pointerToQuestion++) {
            if (newQuestionDocuments[pointerToQuestion].children.length > 0) {
              let newChildrenArray = [];
              for (
                let pointerToChildren = 0;
                pointerToChildren < newQuestionDocuments[pointerToQuestion].children.length;
                pointerToChildren++
              ) {
                if (questionIdMap[newQuestionDocuments[pointerToQuestion].children[pointerToChildren]]) {
                  newChildrenArray.push(
                    questionIdMap[newQuestionDocuments[pointerToQuestion].children[pointerToChildren]],
                  );
                }
              }
              newQuestionDocuments[pointerToQuestion].children = newChildrenArray;
            }

            if (newQuestionDocuments[pointerToQuestion].instanceQuestions.length > 0) {
              let newInstanceArray = [];
              for (
                let pointerToInstance = 0;
                pointerToInstance < newQuestionDocuments[pointerToQuestion].instanceQuestions.length;
                pointerToInstance++
              ) {
                if (questionIdMap[newQuestionDocuments[pointerToQuestion].instanceQuestions[pointerToInstance]]) {
                  newInstanceArray.push(
                    questionIdMap[newQuestionDocuments[pointerToQuestion].instanceQuestions[pointerToInstance]],
                  );
                }
              }
              newQuestionDocuments[pointerToQuestion].instanceQuestions = newInstanceArray;
            }

            if (
              Array.isArray(newQuestionDocuments[pointerToQuestion].visibleIf) &&
              newQuestionDocuments[pointerToQuestion].visibleIf.length > 0
            ) {
              for (
                let pointerToVisibleIf = 0;
                pointerToVisibleIf < newQuestionDocuments[pointerToQuestion].visibleIf.length;
                pointerToVisibleIf++
              ) {
                newQuestionDocuments[pointerToQuestion].visibleIf[pointerToVisibleIf]._id =
                  questionIdMap[newQuestionDocuments[pointerToQuestion].visibleIf[pointerToVisibleIf]._id];
              }
            }

            await database.models.questions.updateOne(
              { _id: newQuestionDocuments[pointerToQuestion]._id },
              newQuestionDocuments[pointerToQuestion],
            );
          }
        }

        return resolve({
          success: true,
          message: messageConstants.apiResponses.DUPLICATED_QUESTIONS_SUCCESSFULLY,
          data: {
            questionIdMap: questionIdMap,
            questionExternalIdMap: questionExternalIdMap,
          },
        });
      } catch (error) {
        return resolve({
          success: false,
          message: error.message,
          data: false,
        });
      }
    });
  }

  /**
   * Delete Question.
   * @method
   * @name delete
   * @param {String} questionId - question Id
   * @returns {String} - message.
   */

  static delete(questionId = '') {
    return new Promise(async (resolve, reject) => {
      try {
        if (questionId == '') {
          throw new Error(messageConstants.apiResponses.QUESTION_ID_REQUIRED_CHECK);
        }

        let criteriaQuestionDocument = await database.models.criteriaQuestions
          .find(
            {
              'evidences.sections.questions._id': ObjectId(questionId),
            },
            { _id: 1, evidences: 1 },
          )
          .lean();

        if (criteriaQuestionDocument && criteriaQuestionDocument.length > 0) {
          for (
            let pointerToCriteriaQuestion = 0;
            pointerToCriteriaQuestion < criteriaQuestionDocument.length;
            pointerToCriteriaQuestion++
          ) {
            let newEvidences = criteriaQuestionDocument[pointerToCriteriaQuestion].evidences;

            if (newEvidences && newEvidences.length > 0) {
              newEvidences.forEach((evidenceMethod) => {
                Object.keys(evidenceMethod.sections).forEach(function (key) {
                  let updatedEvidenceMethod = evidenceMethod.sections[key].questions.filter(
                    (eachQuestion) => eachQuestion._id != questionId.toString(),
                  );

                  evidenceMethod.sections[key].questions = updatedEvidenceMethod;
                });
              });

              let filterQuery = {
                _id: criteriaQuestionDocument[pointerToCriteriaQuestion]._id,
              };

              let criteriaQuestionUpdatedDocument = await database.models.criteriaQuestions.update(
                filterQuery,
                {
                  $set: { evidences: newEvidences },
                },
                { upsert: true },
              );
            }
          }
        }

        let questionDocument = await database.models.questions.remove({ _id: ObjectId(questionId) });

        if (!questionDocument || !questionDocument.deletedCount) {
          throw new Error(messageConstants.apiResponses.QUESTION_COULD_NOT_BE_DELETED);
        }

        return resolve({
          success: true,
          message: messageConstants.apiResponses.QUESTION_DELETED,
          data: false,
        });
      } catch (error) {
        return resolve({
          success: false,
          message: error.message,
          data: false,
        });
      }
    });
  }
  /**
   * Add Question MetaData to Submission Answers
   * @method
   * @name addQuestionMetadataToSubmission
   * @param {Object} submission - observation/survey submission.
   * @returns {JSON} - observation/survey submission details
   */

      static addQuestionMetadataToSubmission(submissionDocument) {
        return new Promise(async (resolve, reject) => {
            try {

                if ( submissionDocument && submissionDocument.answers && Object.keys(submissionDocument.answers).length > 0) {

                    let questionIds = [];
                    for (let questionKey in submissionDocument.answers) {
                        if(gen.utils.isValidMongoId(questionKey))
                        questionIds.push(questionKey);
                    }
                    // return if no valid question-ids are available 
                    if (questionIds.length === 0) {
                      return resolve(submissionDocument);
                    }

                    const questionFilter = {
                      _id: { $in: gen.utils.arrayIdsTobjectIdsNew(questionIds) }
                    }

                    let questionDocuments = await this.questionDocument(
                      questionFilter,
                      [
                        "options",
                        "externalId",
                        "question",
                        "questionNumber",
                        "reportType"
                      ]
                    )
                    

                    if ( questionDocuments.length > 0 ) {

                        for ( let pointerToQuestion = 0; pointerToQuestion < questionDocuments.length; pointerToQuestion++ ) {
                          let currentQuestion = questionDocuments[pointerToQuestion];
                          const qId = currentQuestion._id.toString();
                            if (submissionDocument.answers[qId] !== undefined) {
                              Object.assign(
                                submissionDocument.answers[qId],
                                {
                                  options: currentQuestion.options || [],
                                  externalId: currentQuestion.externalId,
                                  question: currentQuestion.question,
                                  questionNumber: currentQuestion.questionNumber,
                                  reportType: currentQuestion.reportType || "default"
                                }
                              )
                            }

                        }
                    }
                }

              return resolve(submissionDocument);

            } catch (error) {
                return reject({
                    success: false,
                    message: error.message,
                    data: false
                });
            }
        })
    }

  /**
   * Forms and Surveys (admin): edit a question on the template. New project copies are built from the template;
   * a standalone form's shared copy is updated too. Existing project copies and submissions are not changed.
   * Native collections keep fields outside the schemas.
   * @method
   * @name editFormQuestion
   * @param {String} questionId - template question id.
   * @param {Object} data - questionText, questionTextSecondary, options, hint,
   * validation ({ required } only; the other validation rules are kept).
   * @param {String} updatedBy - admin user id.
   * @returns {Object} { questionsUpdated, templateCopiesUpdated, childCopiesUpdated }
   */
  static async editFormQuestion(questionId, data = {}, updatedBy) {
    const id = _formObjectId(questionId, 'questionId');
    const questionsCollection = database.models.questions.collection;
    const question = await questionsCollection.findOne({ _id: id });
    if (!question) {
      throw { status: httpStatusCode.not_found.status, message: messageConstants.apiResponses.QUESTION_NOT_FOUND };
    }

    const now = new Date();
    const questionText = [...(question.question || ['', ''])];
    if (data.questionText !== undefined) questionText[0] = data.questionText;
    if (data.questionTextSecondary !== undefined) questionText[1] = data.questionTextSecondary;

    const changes = { question: questionText };
    if (data.hint !== undefined) changes.hint = data.hint;
    // Only required is set here; the question's other rules (IsNumber, min, max..) stay as they are
    if (data.validation !== undefined) {
      if (typeof data.validation?.required !== 'boolean') {
        throw _formBadRequest(messageConstants.apiResponses.FORM_REQUIRED_NOT_BOOLEAN);
      }
      changes.validation = { ...(question.validation || {}), required: data.validation.required };
    }
    let removedValues = [];
    if (data.options !== undefined) {
      const result = await _formResolveOptions(question, data.options);
      changes.options = result.options;
      removedValues = result.removedValues;
    }

    const questionUpdate = { $set: { ...changes, updatedAt: now } };
    if (updatedBy) questionUpdate.$set.updatedBy = updatedBy;
    // Removed values are never given to a new option, so old answers keep their meaning
    if (removedValues.length) questionUpdate.$addToSet = { removedOptionValues: { $each: removedValues } };
    const templateQuestions = await questionsCollection
      .find({ externalId: question.externalId }, { projection: { _id: 1 } })
      .toArray();
    const questionIds = templateQuestions.map((doc) => doc._id);

    const { templateIds, childIds } = await _formCriteriaIdsForQuestion(id);
    const childIdSet = new Set(childIds.map(String));
    const criteriaQuestionsCollection = database.models.criteriaQuestions.collection;
    const criteriaQuestions = await criteriaQuestionsCollection
      .find({ _id: { $in: [...templateIds, ...childIds] } })
      .toArray();

    const criteriaQuestionsOps = [];
    let templateCopiesUpdated = 0;
    let childCopiesUpdated = 0;
    for (const doc of criteriaQuestions) {
      const isChild = childIdSet.has(String(doc._id));
      let changed = false;
      for (const evidence of doc.evidences || []) {
        for (const section of evidence.sections || []) {
          for (const embedded of section.questions || []) {
            if (!_formIsCopyOf(embedded, question.externalId)) continue;
            Object.assign(embedded, changes, { updatedAt: now });
            // The shared copy also has its own questions document (same _id), which reports read
            if (isChild && embedded._id) questionIds.push(embedded._id);
            changed = true;
          }
        }
      }
      if (!changed) continue;

      criteriaQuestionsOps.push(_formSetEvidences(doc));
      if (isChild) childCopiesUpdated++;
      else templateCopiesUpdated++;
    }

    const [questionsResult] = await _formRunWrites([
      _formWrite(
        questionsCollection,
        [{ updateMany: { filter: { _id: { $in: questionIds } }, update: questionUpdate } }],
        FORM_QUESTION_FIELDS,
        questionIds
      ),
      _formWrite(criteriaQuestionsCollection, criteriaQuestionsOps, FORM_EVIDENCE_FIELDS),
    ]);

    return { questionsUpdated: questionsResult.modifiedCount, templateCopiesUpdated, childCopiesUpdated };
  }

  /**
   * Forms and Surveys (admin): duplicate a question into any tab/card of the form — template question, template
   * criteria and criteriaQuestions, and a standalone form's shared copy. The copy goes right after the "after"
   * question (default: the original), takes that question's card (page, sectionHeader), gets a new externalId and
   * " (Copy)". A copy put in another tab drops its show-condition, since its parent question is in a different tab.
   * @method
   * @name copyFormQuestion
   * @param {String} questionId - template question id.
   * @param {String} criteriaId - template criteria the question belongs to.
   * @param {String} updatedBy - admin user id.
   * @param {Object} target - { criteriaId, afterQuestionId } where to put the copy (default: right below the original).
   * @returns {Object} { _id, externalId, sectionCode, childCopiesUpdated }
   */
  static async copyFormQuestion(questionId, criteriaId, updatedBy, target = {}) {
    const sourceId = _formObjectId(questionId, 'questionId');
    const sourceCriteriaId = _formObjectId(criteriaId, 'criteriaId');
    const anchorId = target.afterQuestionId ? _formObjectId(target.afterQuestionId, 'afterQuestionId') : sourceId;
    const targetCriteriaId = target.criteriaId
      ? _formObjectId(target.criteriaId, 'targetCriteriaId')
      : sourceCriteriaId;
    const questionsCollection = database.models.questions.collection;
    const criteriaCollection = database.models.criteria.collection;
    const criteriaQuestionsCollection = database.models.criteriaQuestions.collection;
    const notFound = (message) => ({ status: httpStatusCode.not_found.status, message });
    const { apiResponses } = messageConstants;

    const [source, anchor, sourceCriteria, targetCriteria] = await Promise.all([
      questionsCollection.findOne({ _id: sourceId }),
      questionsCollection.findOne({ _id: anchorId }),
      criteriaCollection.findOne({ _id: sourceCriteriaId }),
      criteriaCollection.findOne({ _id: targetCriteriaId }),
    ]);
    if (!source) throw notFound(apiResponses.QUESTION_NOT_FOUND);
    if (!anchor) throw notFound(apiResponses.FORM_DESTINATION_QUESTION_NOT_FOUND);
    if (!sourceCriteria || !targetCriteria) throw notFound(apiResponses.CRITERIA_NOT_FOUND);

    const sourceSection = _formSectionCodeOf(sourceCriteria.evidences, sourceId);
    if (!sourceSection) throw _formBadRequest(apiResponses.FORM_QUESTION_NOT_IN_CRITERIA);
    const targetEvidences = targetCriteria.evidences || [];
    const targetSection = _formSectionCodeOf(targetEvidences, anchorId);
    if (!targetSection) throw _formBadRequest(apiResponses.FORM_DESTINATION_NOT_IN_CRITERIA);
    const isOtherTab = sourceSection !== targetSection;

    const newId = new ObjectId();
    _formInsertIdAfter(targetEvidences, anchorId, newId);

    const now = new Date();
    const newExternalId = `${source.externalId}${messageConstants.common.FORM_QUESTION_COPY_EXTERNAL_ID}${Date.now()}`;
    const questionText = [...(source.question || ['', ''])];
    questionText[0] = `${questionText[0] || ''}${messageConstants.common.FORM_QUESTION_COPY_SUFFIX}`;
    const copyFields = {
      question: questionText,
      children: [],
      page: anchor.page,
      sectionHeader: anchor.sectionHeader,
      createdAt: now,
      updatedAt: now,
    };
    if (updatedBy) copyFields.updatedBy = updatedBy;
    const buildCopy = (base, _id, externalId, keepCondition) => {
      const copy = { ...base, ...copyFields, _id, externalId };
      if (!keepCondition) delete copy.visibleIf;
      return copy;
    };

    const { _id, ...sourceFields } = source;
    const newQuestion = buildCopy(sourceFields, newId, newExternalId, !isOtherTab);
    const newQuestions = [newQuestion];
    const criteriaOps = [_formSetEvidences({ _id: targetCriteriaId, evidences: targetEvidences })];
    const criteriaQuestionsOps = [];
    const parentOps = [];
    const pushToParent = ({ _id: parentId, childRef }) =>
      parentOps.push({ updateOne: { filter: { _id: parentId }, update: { $push: { children: childRef } } } });

    // A dependent question's parent should also show the copy (only in the same tab, where the condition is kept)
    if (!isOtherTab) {
      const parents = await questionsCollection
        .find({ children: { $in: [source._id, String(source._id), source.externalId] } })
        .toArray();
      parents.forEach((parent) => {
        const ref = parent.children.find((child) => _formIsSameRef(child, source));
        pushToParent({ _id: parent._id, childRef: _formChildRefForCopy(ref, source, newQuestion) });
      });
    }

    // Only the shared copy of a standalone form; project copies are left as they are. Child copies keep their "-<timestamp>" suffix.
    const childCriteriaIds = await _formSharedChildCriteriaIds([targetCriteriaId]);
    const [templateCq, childCriteria, childCqs] = await Promise.all([
      criteriaQuestionsCollection.findOne({ _id: targetCriteriaId }),
      childCriteriaIds.length ? criteriaCollection.find({ _id: { $in: childCriteriaIds } }).toArray() : [],
      childCriteriaIds.length ? criteriaQuestionsCollection.find({ _id: { $in: childCriteriaIds } }).toArray() : [],
    ]);

    if (
      templateCq &&
      _formInsertEmbeddedAfter(templateCq.evidences, (q) => q.externalId === anchor.externalId, newQuestion)
    ) {
      if (!isOtherTab) _formAddCopyToParents(templateCq.evidences, source, newQuestion);
      criteriaQuestionsOps.push(_formSetEvidences(templateCq));
    }

    const childCqById = new Map(childCqs.map((doc) => [String(doc._id), doc]));
    let childCopiesUpdated = 0;
    for (const child of childCriteria) {
      const childCq = childCqById.get(String(child._id));
      if (!childCq) continue;

      const childAnchor = _formFindEmbedded(childCq.evidences, (q) => _formIsCopyOf(q, anchor.externalId));
      if (!childAnchor) continue;
      const childSource = _formFindEmbedded(childCq.evidences, (q) => _formIsCopyOf(q, source.externalId));
      const suffix = (childAnchor.externalId || '').slice(anchor.externalId.length);
      // Without the source in this child copy, its condition ids are unknown here, so the condition is dropped
      const childCopy = buildCopy(
        childSource || sourceFields,
        new ObjectId(),
        newExternalId + suffix,
        !isOtherTab && !!childSource
      );

      _formInsertEmbeddedAfter(childCq.evidences, (q) => q === childAnchor, childCopy);
      // The shared copy keeps its own questions documents (reports read them), so the copy and its parents get one too
      newQuestions.push(childCopy);
      if (!isOtherTab && childSource) {
        _formAddCopyToParents(childCq.evidences, childSource, childCopy).forEach(pushToParent);
      }
      criteriaQuestionsOps.push(_formSetEvidences(childCq));

      if (_formInsertIdAfter(child.evidences || [], childAnchor._id, childCopy._id)) {
        criteriaOps.push(_formSetEvidences(child));
      }
      childCopiesUpdated++;
    }

    // New question documents first: if a later write fails they are removed again
    await _formRunWrites([
      _formInsert(questionsCollection, newQuestions),
      _formWrite(questionsCollection, parentOps, ['children']),
      _formWrite(criteriaCollection, criteriaOps, FORM_EVIDENCE_FIELDS),
      _formWrite(criteriaQuestionsCollection, criteriaQuestionsOps, FORM_EVIDENCE_FIELDS),
    ]);

    return { _id: newId, externalId: newExternalId, sectionCode: targetSection, childCopiesUpdated };
  }

  /**
   * Forms and Surveys (admin): new order for some questions of one tab (a card). The questions take the same
   * places they had in the tab, in the given order, so questions of other cards do not move. Applied to the
   * template criteria and criteriaQuestions, and a standalone form's shared copy (project copies are left as they are).
   * @method
   * @name reorderFormQuestions
   * @param {String} criteriaId - template criteria holding the questions.
   * @param {Array} questionIds - template question ids in the new order.
   * @param {String} updatedBy - admin user id.
   * @returns {Object} { sectionCode, childCopiesUpdated }
   */
  static async reorderFormQuestions(criteriaId, questionIds, updatedBy) {
    const templateCriteriaId = _formObjectId(criteriaId, 'criteriaId');
    const { apiResponses } = messageConstants;
    if (!Array.isArray(questionIds) || questionIds.length < 2) {
      throw _formBadRequest(apiResponses.FORM_REORDER_MIN_QUESTIONS);
    }
    const ids = questionIds.map((id) => _formObjectId(id, 'questionId'));
    if (new Set(ids.map(String)).size !== ids.length) throw _formBadRequest(apiResponses.FORM_DUPLICATE_QUESTION_IDS);

    const criteriaCollection = database.models.criteria.collection;
    const criteriaQuestionsCollection = database.models.criteriaQuestions.collection;
    const criteria = await criteriaCollection.findOne({
      _id: templateCriteriaId,
      parentCriteriaId: { $exists: false },
    });
    if (!criteria) throw { status: httpStatusCode.not_found.status, message: apiResponses.CRITERIA_NOT_FOUND };

    const sectionCode = _formSectionCodeOf(criteria.evidences, ids[0]);
    const section = _formSection(criteria.evidences, sectionCode);
    const isSameId = (id) => (item) => String(item) === String(id);
    if (!section || !_formReorderInPlace(section.questions, ids.map(isSameId))) {
      throw _formBadRequest(apiResponses.FORM_QUESTIONS_NOT_IN_SAME_TAB);
    }
    const criteriaSet = { evidences: criteria.evidences, updatedAt: new Date() };
    if (updatedBy) criteriaSet.updatedBy = updatedBy;
    const criteriaOps = [{ updateOne: { filter: { _id: templateCriteriaId }, update: { $set: criteriaSet } } }];
    const criteriaQuestionsOps = [];

    const childCriteriaIds = await _formSharedChildCriteriaIds([templateCriteriaId]);
    const [questions, templateCq, childCriteria, childCqs] = await Promise.all([
      database.models.questions.collection.find({ _id: { $in: ids } }, { projection: { externalId: 1 } }).toArray(),
      criteriaQuestionsCollection.findOne({ _id: templateCriteriaId }),
      childCriteriaIds.length ? criteriaCollection.find({ _id: { $in: childCriteriaIds } }).toArray() : [],
      childCriteriaIds.length ? criteriaQuestionsCollection.find({ _id: { $in: childCriteriaIds } }).toArray() : [],
    ]);
    const externalIdById = new Map(questions.map((question) => [String(question._id), question.externalId]));
    const externalIds = ids.map((id) => externalIdById.get(String(id)));

    const templateCqSection = templateCq && _formSection(templateCq.evidences, sectionCode);
    if (
      templateCqSection &&
      _formReorderInPlace(
        templateCqSection.questions,
        externalIds.map((e) => (q) => q.externalId === e)
      )
    ) {
      criteriaQuestionsOps.push(_formSetEvidences(templateCq));
    }

    const childCqById = new Map(childCqs.map((doc) => [String(doc._id), doc]));
    let childCopiesUpdated = 0;
    for (const child of childCriteria) {
      const childCq = childCqById.get(String(child._id));
      const childCqSection = childCq && _formSection(childCq.evidences, sectionCode);
      if (!childCqSection) continue;
      const embedded = externalIds.map((e) => (childCqSection.questions || []).find((q) => _formIsCopyOf(q, e)));
      if (embedded.some((q) => !q)) continue;

      _formReorderInPlace(
        childCqSection.questions,
        embedded.map((q) => (item) => item === q)
      );
      criteriaQuestionsOps.push(_formSetEvidences(childCq));
      const childSection = _formSection(child.evidences, sectionCode);
      if (
        childSection &&
        _formReorderInPlace(
          childSection.questions,
          embedded.map((q) => isSameId(q._id))
        )
      ) {
        criteriaOps.push(_formSetEvidences(child));
      }
      childCopiesUpdated++;
    }

    await _formRunWrites([
      _formWrite(criteriaCollection, criteriaOps, [...FORM_EVIDENCE_FIELDS, 'updatedAt', 'updatedBy']),
      _formWrite(criteriaQuestionsCollection, criteriaQuestionsOps, FORM_EVIDENCE_FIELDS),
    ]);

    return { sectionCode, childCopiesUpdated };
  }
};

// Fields saved before a Forms and Surveys write, to put back if a later write fails
const FORM_EVIDENCE_FIELDS = ['evidences'];
const FORM_QUESTION_FIELDS = [
  'question',
  'options',
  'hint',
  'validation',
  'removedOptionValues',
  'updatedAt',
  'updatedBy',
];

/**
 * Runs the writes one after another. Transactions need a replica set, which samiksha's MongoDB may not be, so
 * instead: when a write fails, the writes already made (and the failed one, which may be half done) are undone in reverse order
 * and the error is thrown. A failed undo is logged.
 */
async function _formRunWrites(writes) {
  const started = [];
  const results = [];
  try {
    for (const write of writes) {
      if (!write) {
        results.push(null);
        continue;
      }
      started.push(write);
      results.push(await write.run());
    }
  } catch (error) {
    for (const write of started.reverse()) {
      try {
        await write.undo();
      } catch (undoError) {
        log.error(`Forms and Surveys: undo after a failed write also failed: ${undoError.message}`);
      }
    }
    throw error;
  }
  return results;
}

/** A bulkWrite that first saves `fields` of the documents it changes (`ids`, by default the updateOne filters) */
function _formWrite(collection, ops, fields, ids = ops.map((op) => op.updateOne.filter._id)) {
  if (!ops.length) return null;
  let restoreOps = [];
  return {
    run: async () => {
      restoreOps = await _formSnapshot(collection, ids, fields);
      return collection.bulkWrite(ops);
    },
    undo: async () => {
      if (restoreOps.length) await collection.bulkWrite(restoreOps);
    },
  };
}

function _formInsert(collection, docs) {
  if (!docs.length) return null;
  return {
    run: () => collection.insertMany(docs),
    undo: () => collection.deleteMany({ _id: { $in: docs.map((doc) => doc._id) } }),
  };
}

/** updateOne ops that put `fields` back to their current values (a missing field is unset again) */
async function _formSnapshot(collection, ids, fields) {
  if (!ids.length) return [];
  const projection = Object.fromEntries(fields.map((field) => [field, 1]));
  const docs = await collection.find({ _id: { $in: ids } }, { projection }).toArray();
  return docs.map((doc) => {
    const $set = {};
    const $unset = {};
    fields.forEach((field) => {
      if (doc[field] === undefined) $unset[field] = '';
      else $set[field] = doc[field];
    });
    const update = {};
    if (Object.keys($set).length) update.$set = $set;
    if (Object.keys($unset).length) update.$unset = $unset;
    return { updateOne: { filter: { _id: doc._id }, update } };
  });
}

function _formBadRequest(message) {
  return { status: httpStatusCode.bad_request.status, message };
}

/** bulkWrite op that saves a criteria / criteriaQuestions document's evidences */
function _formSetEvidences(doc) {
  return { updateOne: { filter: { _id: doc._id }, update: { $set: { evidences: doc.evidences } } } };
}

function _formObjectId(id, label) {
  if (!gen.utils.isValidMongoId(String(id))) {
    throw _formBadRequest(`${messageConstants.apiResponses.FORM_INVALID_ID} ${label}`);
  }
  return new ObjectId(String(id));
}

// Child solutions keep their own copy of each question with externalId "<templateExternalId>-<timestamp>"
function _formIsCopyOf(question, externalId) {
  return question.externalId === externalId || (question.externalId || '').startsWith(`${externalId}-`);
}

function _formIsSameRef(ref, question) {
  return String(ref) === String(question._id) || String(ref) === question.externalId;
}

/** children[] entry for a copy, in the same form the parent stores for the source (ObjectId, string or externalId) */
function _formChildRefForCopy(existingRef, source, copy) {
  if (String(existingRef) === source.externalId) return copy.externalId;
  return typeof existingRef === 'string' ? String(copy._id) : copy._id;
}

/** Insert newId right after sourceId inside criteria.evidences[].sections[].questions (a list of ids) */
function _formInsertIdAfter(evidences, sourceId, newId) {
  for (const evidence of evidences || []) {
    for (const section of evidence.sections || []) {
      const ids = section.questions || [];
      const index = ids.findIndex((id) => String(id) === String(sourceId));
      if (index >= 0) {
        ids.splice(index + 1, 0, newId);
        return true;
      }
    }
  }
  return false;
}

/** Code (S1, S2..) of the section (tab) whose question id list has this id */
function _formSectionCodeOf(evidences, questionId) {
  for (const evidence of evidences || []) {
    for (const section of evidence.sections || []) {
      if ((section.questions || []).some((id) => String(id) === String(questionId))) return section.code;
    }
  }
  return null;
}

function _formSection(evidences, sectionCode) {
  for (const evidence of evidences || []) {
    const section = (evidence.sections || []).find((item) => item.code === sectionCode);
    if (section) return section;
  }
  return null;
}

/**
 * Puts the items matched by `matchers` (one per item, in the wanted order) back into the places they had in `list`.
 * Returns false (and leaves the list as it is) when an item is not found.
 */
function _formReorderInPlace(list, matchers) {
  if (!Array.isArray(list)) return false;
  const used = new Set();
  const indexes = [];
  for (const matches of matchers) {
    const index = list.findIndex((item, i) => !used.has(i) && matches(item));
    if (index < 0) return false;
    used.add(index);
    indexes.push(index);
  }
  const items = indexes.map((index) => list[index]);
  [...indexes].sort((a, b) => a - b).forEach((index, i) => (list[index] = items[i]));
  return true;
}

function _formFindEmbedded(evidences, predicate) {
  for (const evidence of evidences || []) {
    for (const section of evidence.sections || []) {
      const found = (section.questions || []).find(predicate);
      if (found) return found;
    }
  }
  return null;
}

/** Put a copy right after the matched embedded question; returns the matched question */
function _formInsertEmbeddedAfter(evidences, isAnchor, copy) {
  for (const evidence of evidences || []) {
    for (const section of evidence.sections || []) {
      const questions = section.questions || [];
      const index = questions.findIndex(isAnchor);
      if (index < 0) continue;
      questions.splice(index + 1, 0, copy);
      return questions[index];
    }
  }
  return null;
}

/** Add the copy to children[] of every embedded question that has the source as a child */
function _formAddCopyToParents(evidences, source, copy) {
  const updatedParents = [];
  for (const evidence of evidences || []) {
    for (const section of evidence.sections || []) {
      for (const parent of section.questions || []) {
        if (!Array.isArray(parent.children)) continue;
        const ref = parent.children.find((child) => _formIsSameRef(child, source));
        if (ref === undefined) continue;
        const childRef = _formChildRefForCopy(ref, source, copy);
        parent.children.push(childRef);
        updatedParents.push({ _id: parent._id, childRef });
      }
    }
  }
  return updatedParents;
}

/**
 * Validates an edited options list: existing options keep their value (labels can change), options without a
 * value are new and get the next free value (e.g. R8), and an option another question's condition uses cannot be removed.
 */
async function _formResolveOptions(question, options) {
  const { apiResponses } = messageConstants;
  if (!Array.isArray(options) || !options.length) throw _formBadRequest(apiResponses.FORM_OPTION_REQUIRED);

  const current = question.options || [];
  const currentByValue = new Map(current.map((option) => [String(option.value), option]));
  const seen = new Set();
  for (const option of options) {
    if (!option || typeof option.label !== 'string' || !option.label.trim()) {
      throw _formBadRequest(apiResponses.FORM_OPTION_LABEL_REQUIRED);
    }
    const value = option.value === undefined || option.value === null ? '' : String(option.value);
    if (!value) continue;
    if (!currentByValue.has(value)) throw _formBadRequest(`${apiResponses.FORM_UNKNOWN_OPTION_VALUE} ${value}`);
    if (seen.has(value)) throw _formBadRequest(`${apiResponses.FORM_DUPLICATE_OPTION_VALUE} ${value}`);
    seen.add(value);
  }

  const removedValues = current.map((option) => String(option.value)).filter((value) => !seen.has(value));
  if (removedValues.length) {
    const dependents = await database.models.questions.collection
      .find(
        { 'visibleIf._id': { $in: [question.externalId, question._id, String(question._id)] } },
        { projection: { question: 1, visibleIf: 1 } }
      )
      .toArray();
    for (const dependent of dependents) {
      const conditions = Array.isArray(dependent.visibleIf) ? dependent.visibleIf : [dependent.visibleIf];
      const used = conditions
        .flatMap((condition) => (Array.isArray(condition?.value) ? condition.value : [condition?.value]))
        .map(String)
        .find((value) => removedValues.includes(value));
      if (used) {
        throw _formBadRequest(`${used} ${apiResponses.FORM_OPTION_IN_USE} "${(dependent.question || [])[0] || ''}"`);
      }
    }
  }

  // Next value continues the existing pattern (R1..R7 -> R8), skipping every value used before
  const used = [...current.map((option) => String(option.value)), ...(question.removedOptionValues || []).map(String)];
  const prefix = (used.find((value) => /^[A-Za-z]*\d+$/.test(value)) || 'R').replace(/\d+$/, '');
  let next = used.reduce((max, value) => {
    const match = value.match(/^[A-Za-z]*(\d+)$/);
    return match ? Math.max(max, Number(match[1])) : max;
  }, 0);

  const resolved = options.map((option) => {
    const label = option.label.trim();
    const value = option.value === undefined || option.value === null ? '' : String(option.value);
    if (value) return { ...currentByValue.get(value), label };
    next += 1;
    return { value: `${prefix}${next}`, label };
  });
  return { options: resolved, removedValues };
}

/** Template criteria holding the question, and the child criteria that must get the change too */
async function _formCriteriaIdsForQuestion(questionId) {
  const templateCriteria = await database.models.criteria.collection
    .find(
      {
        parentCriteriaId: { $exists: false },
        'evidences.sections.questions': { $in: [questionId, String(questionId)] },
      },
      { projection: { _id: 1 } }
    )
    .toArray();
  const templateIds = templateCriteria.map((criteria) => criteria._id);

  return { templateIds, childIds: await _formSharedChildCriteriaIds(templateIds) };
}

/**
 * Child criteria to keep in sync with the template. Project forms get a new child copy for every new project
 * (built from the template), so their existing copies are left as they are. Standalone forms have one shared
 * child copy that is never rebuilt, so it is updated with the template.
 */
async function _formSharedChildCriteriaIds(templateCriteriaIds) {
  if (!templateCriteriaIds.length) return [];
  const solutionsCollection = database.models.solutions.collection;

  const templates = await solutionsCollection
    .find(
      { parentSolutionId: { $exists: false }, 'themes.criteria.criteriaId': { $in: templateCriteriaIds } },
      { projection: { _id: 1, referenceFrom: 1 } }
    )
    .toArray();
  const standaloneIds = templates
    .filter((solution) => solution.referenceFrom !== messageConstants.common.PROJECT)
    .map((solution) => solution._id);
  if (!standaloneIds.length) return [];

  const children = await solutionsCollection
    .find({ parentSolutionId: { $in: standaloneIds } }, { projection: { themes: 1 } })
    .toArray();
  const childCriteriaIds = [];
  const walk = (themes) =>
    (themes || []).forEach((theme) => {
      (theme.criteria || []).forEach((criteria) => criteria.criteriaId && childCriteriaIds.push(criteria.criteriaId));
      walk(theme.children);
    });
  children.forEach((child) => walk(child.themes));
  if (!childCriteriaIds.length) return [];

  const childCriteria = await database.models.criteria.collection
    .find(
      { _id: { $in: childCriteriaIds }, parentCriteriaId: { $in: templateCriteriaIds } },
      { projection: { _id: 1 } }
    )
    .toArray();
  return childCriteria.map((criteria) => criteria._id);
}